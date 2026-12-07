# Loader and render helpers for GEE-derived COGs.
#
# Each .qmd map chunk calls local_raster("<layer_id>") to obtain a
# terra::SpatRaster ready for mapview / leaflet / tmap display.
# The loader resolves the path against data/rendered/ in the committed repo
# or, if the layer is flagged oversize, against a piggyback cache.

suppressPackageStartupMessages({
  library(terra)
  library(yaml)
})

# Large rasters make terra print progress bars, which would appear in the
# book under a map.
terra::terraOptions(progress = 0)

.manifest_cache <- new.env(parent = emptyenv())

load_manifest <- function() {
  if (is.null(.manifest_cache$data)) {
    fp <- here::here("gee", "layer_manifest.yaml")
    .manifest_cache$data <- yaml::read_yaml(fp)
  }
  .manifest_cache$data
}

layer_spec <- function(id) {
  m <- load_manifest()
  hit <- Filter(function(s) s$id == id, m$layers)
  if (!length(hit)) stop(sprintf("Unknown layer id: %s", id), call. = FALSE)
  hit[[1]]
}

# Path resolver: committed COG first, piggyback cache fallback.
resolve_cog_path <- function(id) {
  local <- here::here("data", "rendered", paste0(id, ".tif"))
  if (file.exists(local)) return(local)

  cache <- here::here(".piggyback_cache", paste0(id, ".tif"))
  if (file.exists(cache)) return(cache)

  # Fetch from GitHub release if piggyback is set up.
  if (requireNamespace("piggyback", quietly = TRUE)) {
    dir.create(dirname(cache), showWarnings = FALSE, recursive = TRUE)
    try(piggyback::pb_download(
      file  = paste0(id, ".tif"),
      dest  = dirname(cache),
      tag   = "gee-exports-v1",
      repo  = "seamusrobertmurphy/TREES-wildfire-replications"
    ), silent = TRUE)
    if (file.exists(cache)) return(cache)
  }
  stop(sprintf(
    "COG not found for %s. Ran `Rscript gee/download_cogs.R --only %s`?",
    id, id
  ), call. = FALSE)
}

local_raster <- function(id, display_crs = "EPSG:4326") {
  fp <- resolve_cog_path(id)
  r  <- terra::rast(fp)
  if (!is.null(display_crs)) {
    current <- terra::crs(r, describe = TRUE)$code
    want    <- sub("EPSG:", "", display_crs)
    if (is.na(current) || !identical(as.character(current), want)) {
      method <- if (grepl("display", id)) "bilinear" else "near"
      r <- terra::project(r, display_crs, method = method)
    }
  }
  r
}

# Vector AOI loader. The GPKG written by gee/download_cogs.R is multilayer:
# `country` (GAUL level 0 dissolved) and `states` (GAUL level 1).
local_aoi <- function(level = c("country", "states")) {
  level <- match.arg(level)
  fp <- here::here("data", "rendered", "aoi_honduras.gpkg")
  if (!file.exists(fp)) {
    stop("AOI GPKG missing. Run gee/download_cogs.R.", call. = FALSE)
  }
  suppressMessages(sf::st_read(fp, layer = level, quiet = TRUE))
}

# Web map size. Every map stores its rasters and borders inside the page, so
# both are reduced to keep each page small enough for quarto.pub. Rasters are
# thinned to at most this many cells, and borders are simplified for display.
tmap::tmap_options(raster.max_cells = 2e5)

# Every web map opens on mainland Honduras and the Bay Islands. Without this,
# the view stretches to the Swan Islands at 17.4 N, 83.9 W. The box sets only
# where the map opens, and every layer is still drawn whole.
tmap::tmap_options(bbox = sf::st_bbox(
  c(xmin = -89.4, ymin = 12.95, xmax = -83.1, ymax = 16.55), crs = 4326))

map_outline <- function(x, tolerance_m = 1000) {
  y <- sf::st_transform(x, 32616)
  y <- sf::st_simplify(y, preserveTopology = TRUE, dTolerance = tolerance_m)
  # Islets under 1 km2 hold half the border points but do not show at this scale.
  keep_large <- function(g) {
    parts <- sf::st_cast(sf::st_sfc(g, crs = 32616), "POLYGON")
    area  <- as.numeric(sf::st_area(parts))
    big   <- if (any(area >= 1e6)) area >= 1e6 else area == max(area)
    sf::st_combine(parts[big])[[1]]
  }
  sf::st_geometry(y) <- sf::st_sfc(lapply(sf::st_geometry(y), keep_large), crs = 32616)
  y <- sf::st_transform(y, 4326)
  # Four decimal places of a degree is about 11 m, finer than the map shows.
  sf::st_geometry(y) <- sf::st_sfc(lapply(sf::st_geometry(y), function(g)
    structure(rapply(unclass(g), round, how = "replace", digits = 4), class = class(g))), crs = 4326)
  y
}

# Mask a raster, or a layer id, to the exact Honduras border for display.
clip_to_country <- function(r) {
  r   <- if (inherits(r, "SpatRaster")) r else local_raster(r)
  aoi <- terra::project(terra::vect(local_aoi("country")), terra::crs(r))
  terra::mask(terra::crop(r, aoi), aoi)
}

# --- tmap helpers ---------------------------------------------------------
#
# Every live-GEE map chunk is rewritten to use these. They take a manifest
# layer id and the palette from R/palettes.R and emit a tmap layer that
# renders identically in `tmap_mode("view")` (HTML leaflet) and in the
# static plot mode (PDF).

#' Categorical raster layer with a named palette (e.g. IGBP, IPCC climate).
#' Colours and labels are listed for classes 1, 2, 3 and so on. The levels are
#' fixed to those class numbers, so a class keeps its own colour when a lower
#' class is absent, and the legend lists only the classes drawn.
#'
#' @param id           manifest layer id (resolved via local_raster())
#' @param palette      list with $colors, optionally $min/$max and $labels
#' @param title        legend title
#' @param group        leaflet group (defaults to title)
#' @param alpha        fill opacity; defaults to 0.7 to match original maps
tm_local_categorical <- function(id, palette, title, group = NULL, alpha = 0.7) {
  r   <- clip_to_country(id)
  grp <- group %||% title
  r[is.na(r) | r == 0] <- NA
  tmap::tm_shape(r) +
    tmap::tm_raster(
      col.scale  = tmap::tm_scale_categorical(
        values       = palette$colors,
        levels       = seq_along(palette$colors),
        levels.drop  = TRUE,
        value.na     = NA,
        labels       = palette$labels
      ),
      col.legend = tmap::tm_legend(title = title, show = !is.null(palette$labels)),
      col_alpha  = alpha,
      group      = grp
    )
}

#' Single-colour mask layer (burn area overlays, active fire dots, etc.).
#' Treats value 0 / NA as transparent.
tm_local_mask <- function(id, colour, title, group = NULL, alpha = 0.7) {
  r <- clip_to_country(id)
  r[is.na(r) | r == 0] <- NA
  grp <- group %||% title
  tmap::tm_shape(r) +
    tmap::tm_raster(
      col.scale  = tmap::tm_scale_categorical(values = colour, value.na = NA),
      col.legend = tmap::tm_legend(title = title, show = FALSE),
      col_alpha  = alpha,
      group      = grp
    )
}

#' Continuous raster layer (dNBR, forest cover percent, etc.).
tm_local_continuous <- function(id, palette_colours, title,
                                breaks = NULL, group = NULL, alpha = 0.7) {
  r   <- clip_to_country(id)
  grp <- group %||% title
  scale <- if (is.null(breaks)) {
    tmap::tm_scale_continuous(values = palette_colours)
  } else {
    tmap::tm_scale_intervals(values = palette_colours, breaks = breaks)
  }
  tmap::tm_shape(r) +
    tmap::tm_raster(
      col.scale  = scale,
      col.legend = tmap::tm_legend(title = title),
      col_alpha  = alpha,
      group      = grp
    )
}

#' Compute the burn-edge mask locally from the binary burn composite.
#' Mirrors the original focal_max(1, "square") − burn operation done in GEE.
local_burn_edges <- function(id = "mcd64a1_burn_2000_2025_max") {
  r  <- local_raster(id)
  rb <- !is.na(r) & r > 0
  e  <- terra::focal(rb, w = 3, fun = "max", na.policy = "omit") - rb
  e[e <= 0] <- NA
  e
}

#' Reclassify IGBP 17-class to 3 IPCC fire categories (forest / savanna / other).
local_fire_categories <- function(id = "mcd12q1_igbp_2020") {
  r <- local_raster(id)
  rcl <- matrix(c(
     1,1,  2,1,  3,1,  4,1,  5,1,
     6,2,  7,2,  8,2,  9,2, 10,2,
    11,3, 12,3, 13,3, 14,3, 15,3, 16,3, 17,3
  ), ncol = 2, byrow = TRUE)
  terra::classify(r, rcl, others = NA)
}

#' Forest strata (tropical moist / dry / temperate / boreal) from IGBP + WorldClim.
#' WorldClim bio is 1 km; IGBP is 500 m. Resample WorldClim to the IGBP grid so
#' the boolean operations broadcast across identical extents.
local_forest_strata <- function() {
  igbp <- local_raster("mcd12q1_igbp_2020")
  bio  <- local_raster("worldclim_bio01_bio12")
  bio  <- terra::resample(bio, igbp, method = "near")
  temp   <- bio[[1]]         # bio01, °C × 10
  precip <- bio[[2]]         # bio12, mm
  forest <- igbp >= 1 & igbp <= 5
  trop   <- temp > 180
  trop_m <- forest & trop & precip > 1500
  trop_d <- forest & trop & precip <= 1500
  temp_z <- forest & temp > 0 & temp <= 180
  boreal <- forest & temp <= 0
  out    <- terra::init(igbp, 0L)
  out[trop_m] <- 1L
  out[trop_d] <- 2L
  out[temp_z] <- 3L
  out[boreal] <- 4L
  out[out == 0] <- NA
  out
}

#' Save an image that a chunk computed in Earth Engine as an asset in the
#' book's asset folder, download the asset to data/rendered/, and return the
#' file as a raster for mapping. Each step runs only when its output is
#' missing, so the map shows exactly the image the chunk computed. The file
#' uses the grid of the other book layers, UTM zone 16N at 500 m.
#'
#' @param image    ee$Image computed in the chunk
#' @param id       name of the asset and of the file
#' @param region   ee$Geometry of Honduras
#' @param datatype terra data type of the saved file
local_ee_layer <- function(image, id, region, datatype = "INT1U") {
  fp <- here::here("data", "rendered", paste0(id, ".tif"))
  if (!file.exists(fp)) {
    ee       <- reticulate::import("ee")
    asset_id <- paste0(load_manifest()$asset_root, "/", id)
    grid     <- list(500, 0, 246000, 0, -500, 1928500)
    have <- tryCatch({ ee$data$getAsset(asset_id); TRUE }, error = function(e) FALSE)
    if (!have) {
      task <- ee$batch$Export$image$toAsset(
        image            = image,
        description      = id,
        assetId          = asset_id,
        region           = region,
        crs              = "EPSG:32616",
        crsTransform     = grid,
        pyramidingPolicy = list(.default = "mode"),
        maxPixels        = 1e10
      )
      task$start()
      repeat {
        state <- task$status()$state
        if (state %in% c("COMPLETED", "FAILED", "CANCELLED")) break
        Sys.sleep(10)
      }
      if (state != "COMPLETED") {
        stop(sprintf("Export of %s ended %s", id, state), call. = FALSE)
      }
    }
    url <- ee$Image(asset_id)$getDownloadURL(list(
      region = region, crs = "EPSG:32616", crs_transform = grid,
      format = "GEO_TIFF"
    ))
    tmp <- tempfile(fileext = ".tif")
    utils::download.file(url, tmp, mode = "wb", quiet = TRUE)
    r <- terra::rast(tmp)
    # Earth Engine writes blank pixels of a decimal image as minus infinity.
    r <- terra::ifel(is.infinite(r), NA, r)
    names(r) <- id
    terra::writeRaster(r, fp, filetype = "COG",
      datatype = datatype, gdal = c("COMPRESS=DEFLATE", "PREDICTOR=2"),
      overwrite = TRUE)
  }
  local_raster(id)
}
