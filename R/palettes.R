# Shared colour palettes for the book.
#
# Centralising these so render chunks always match the original GEE visParams.
# Each list corresponds to one visualisation and is consumed by R/local_rasters.R
# and by the leaflet / tmap map-building code in the .qmd files.

ipcc_climate_palette <- list(
  min    = 1L,
  max    = 12L,
  colors = c(
    # The four tropical zones, the only ones near Honduras, use bright colours
    # that stand out on satellite imagery and from the red burns drawn on top.
    "#FFFF00", "#00FFFF", "#00FF00", "#FF9900",
    "#7570B3", "#A6761D", "#4682B4", "#87CEEB",
    "#006400", "#8FBC8F", "#B0B0B0", "#E0E0E0"
  ),
  labels = c(
    "1 Tropical Montane",  "2 Tropical Wet",
    "3 Tropical Moist",    "4 Tropical Dry",
    "5 Warm Temp. Moist",  "6 Warm Temp. Dry",
    "7 Cool Temp. Moist",  "8 Cool Temp. Dry",
    "9 Boreal Moist",      "10 Boreal Dry",
    "11 Polar Moist",      "12 Polar Dry"
  )
)

ipcc_soils_palette <- list(
  min    = 1L,
  max    = 13L,
  colors = c(
    "#E0E0E0", "#A66F03", "#FFD27F", "#FEBDBD", "#2A7200",
    "#D7D69D", "#676767", "#FFFFBD", "#9B9B9B", "#0083A8",
    "#8303A7", "#BDE7FF", "black"
  ),
  # Class names follow Sinitambirivoutin et al. (2024), Table A.1 and Fig. 3,
  # https://doi.org/10.1016/j.catena.2024.108258. The paper gives no codes.
  # Codes 2, 3, 5, 6, 8, 10 and 11 are named from the colour pairs in
  # visible_colors and visible_labels below. Code 1 falls on the Greenland ice
  # sheet and code 12 on Lago de Yojoa and Lake Victoria in the authors' image,
  # users/ABC-Map/Soils/IPCC-Soils-2023. Codes 4, 7, 9 and 13 do not occur in
  # Honduras and are not named here.
  labels = c(
    "Glaciers (GG)", "High activity clay (HAC)", "Low activity clay (LAC)",
    "Class 4", "Organic soils (ORG)", "Spodic soils (POD)", "Class 7",
    "Sandy soils (SAN)", "Class 9", "Volcanic soils (VOL)",
    "Wetland soils (WET)", "Open water (WR)", "Class 13"
  ),
  visible_colors = c(
    "#A66F03", "#FFD27F", "#2A7200", "#D7D69D",
    "#FFFFBD", "#0083A8", "#8303A7"
  ),
  visible_labels = c(
    "High activity clay (HAC)", "Low activity clay (LAC)",
    "Organic soils (ORG)",      "Spodic soils (POD)",
    "Sandy soils (SAN)",        "Volcanic soils (VOL)",
    "Wetland soils (WET)"
  )
)

igbp_palette <- list(
  min    = 0L,
  max    = 17L,
  colors = c(
    "#05450a", "#086a10", "#54a708", "#78d203", "#009900",
    "#c6b044", "#dcd159", "#dade48", "#fbff13", "#b6ff05",
    "#27ff87", "#c24f44", "#a5a5a5", "#ff6d4c", "#69fff8",
    "#f9ffa4", "#1c0dff"
  )
)

fire_categories_palette <- list(
  min    = 1L,
  max    = 3L,
  colors = c("#006400", "#DAA520", "#D3D3D3"),
  labels = c(
    "Forest (IGBP 1–5)",
    "Savanna (IGBP 6–10)",
    "Other (IGBP 11–17, excluded)"
  )
)

forest_strata_palette <- list(
  min    = 1L,
  max    = 4L,
  colors = c("#00FF00", "#FFFF00", "#00FFFF", "#FF00FF"),
  labels = c(
    "Tropical Moist (M₂ 120–164 t/ha)",
    "Tropical Dry (M₂ 84 t/ha)",
    "Temperate (M₂ 50 t/ha)",
    "Boreal (M₂ 41 t/ha)"
  )
)

burn_palette <- list(
  fill       = "red",
  edge_fill  = "#FFFF00",
  min        = 0L,
  max        = 1L,
  label      = "Burn Area",
  title      = "MCD64A1 (2000–2025)"
)

filter_palette <- list(
  pre_fill  = "red",
  post_fill = "yellow",
  min       = 0L,
  max       = 1L
)

fire_agreement_palette <- list(
  overlap_fill = "green",
  ba_only_fill = "blue",
  af_only_fill = "red",
  min          = 0L,
  max          = 1L
)
