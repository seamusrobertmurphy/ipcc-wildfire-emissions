// IPCC Tier 1 fire emissions by country, 2001 to 2025, on the 500 m MODIS grid
// The four steps of the ebook in one script, burned area, fuel strata, fuel consumption and emissions
// Every figure is computed live for the country and year chosen in the panel
// https://seamusrobertmurphy.github.io/ipcc-wildfire-emissions/
// https://github.com/seamusrobertmurphy/ipcc-wildfire-emissions

// Import & Tidy
// MODIS MCD64A1 Collection 6.1 monthly burned area, 500 m
// https://developers.google.com/earth-engine/datasets/catalog/MODIS_061_MCD64A1
var mcd64 = ee.ImageCollection('MODIS/061/MCD64A1');
// MODIS MCD12Q1 Collection 6.1 yearly land cover, IGBP classes in band LC_Type1
// https://developers.google.com/earth-engine/datasets/catalog/MODIS_061_MCD12Q1
var mcd12 = ee.ImageCollection('MODIS/061/MCD12Q1').select('LC_Type1');
// WorldClim V1 bioclimatic variables, bio01 mean temperature in degrees C x 10, bio12 rainfall in mm
// https://developers.google.com/earth-engine/datasets/catalog/WORLDCLIM_V1_BIO
var bio = ee.Image('WORLDCLIM/V1/BIO');
// FAO GAUL 2015 country borders
// https://developers.google.com/earth-engine/datasets/catalog/FAO_GAUL_2015_level1
var gaul = ee.FeatureCollection('FAO/GAUL/2015/level0');

var first = 2001, last = 2025;
var start = {country: 'Honduras', year: 2020};
var modis = mcd64.first().projection();                      // sinusoidal MODIS grid, summed as in chapter 1
var scale = modis.nominalScale();

// Fuel strata, fuel consumption MB x Cf in t DM per ha, IPCC (2019) Table 2.4
// https://www.ipcc-nggip.iges.or.jp/public/2019rf/pdf/4_Volume4/19R_V4_Ch02_Generic%20Methods.pdf#page=52
// Emission factors in g per kg DM, IPCC (2019) Table 2.5
// https://www.ipcc-nggip.iges.or.jp/public/2019rf/pdf/4_Volume4/19R_V4_Ch02_Generic%20Methods.pdf#page=54
var strata = [
  {name: 'Humid tropical forest',   colour: '00FF00', fuel: 43.1, ch4: 6.8, n2o: 0.20, co2: 1580},
  {name: 'Other forest, tropical',  colour: 'FFFF00', fuel: 32.6, ch4: 6.8, n2o: 0.20, co2: 1580},
  {name: 'Other forest, temperate', colour: '00FFFF', fuel: 23.7, ch4: 4.7, n2o: 0.26, co2: 1569},
  {name: 'Other forest, boreal',    colour: 'FF00FF', fuel: 18.5, ch4: 4.7, n2o: 0.26, co2: 1569},
  {name: 'Savanna and grassland',   colour: 'FF9900', fuel: 7.0,  ch4: 2.3, n2o: 0.21, co2: 0}   // savanna CO2 regrows, so none at Tier 1
];
var gwp = {ch4: 28, n2o: 265};                                // AR5 100-year values without feedbacks, as FAOSTAT uses
var lookup = function (key) { return [0].concat(strata.map(function (s) { return s[key]; })); };
var codes = [0, 1, 2, 3, 4, 5];                               // 0 is other land, or forest with no WorldClim value

// Burned Area, chapter 1, each pixel counted once a year when its burn date is known to within 20 days
var burned = function (y) {
  return mcd64.filter(ee.Filter.calendarRange(y, y, 'year'))
    .map(function (i) { return i.select('BurnDate').gt(0).and(i.select('Uncertainty').lt(20)); })
    .max().selfMask().rename('burned');
};

// Fuel Strata, chapter 2, IGBP 1 to 5 forest split by climate, IGBP 6 to 10 savanna and grassland
// From 2023 the previous year's land cover, the map with which FAOSTAT's figures matched in chapter 1
var landCover = function (y) {
  y = ee.Number(y);
  var lcYear = y.subtract(y.gte(2023));
  return ee.Image(mcd12.filter(ee.Filter.calendarRange(lcYear, lcYear, 'year')).first());
};
var temp = bio.select('bio01'), rain = bio.select('bio12');
var tropical = temp.gt(180), humid = tropical.and(rain.gt(1500));   // above 18 degrees C, and above 1500 mm
var temperate = temp.gte(0).and(temp.lte(180)), boreal = temp.lt(0);
var stratify = function (lc) {
  var forest = lc.gte(1).and(lc.lte(5));
  return ee.Image(0)
    .where(forest.and(humid), 1)
    .where(forest.and(humid.not()).and(tropical), 2)
    .where(forest.and(temperate), 3)
    .where(forest.and(boreal), 4)
    .where(lc.gte(6).and(lc.lte(10)), 5)
    .rename('stratum').toByte();
};

// Fuel Consumption, chapter 3, t DM per ha on each burned pixel
var fuelOf = function (stratum, fire) {
  return stratum.remap(codes, lookup('fuel')).updateMask(fire).updateMask(stratum.gt(0)).rename('fuel');
};

// Emissions, chapter 4, Equation 2.27, CH4 and N2O as t CO2-eq per ha
var co2eqOf = function (stratum, fire) {
  var factor = strata.map(function (s) { return (s.ch4 * gwp.ch4 + s.n2o * gwp.n2o) / 1000; });
  return fuelOf(stratum, fire).multiply(stratum.remap(codes, [0].concat(factor))).rename('co2eq');
};

// National Totals, burned hectares of each stratum in a country and year
// The country is painted as a mask over its bounding rectangle, because summing inside its outline is far slower
var inside = function (country) { return ee.Image().paint(country, 1); };
var totals = function (country, y) {
  return ee.Image.pixelArea().divide(1e4).addBands(stratify(landCover(y)))
    .updateMask(burned(y)).updateMask(inside(country))
    .reduceRegion({reducer: ee.Reducer.sum().group(1, 'stratum'), geometry: country.geometry().bounds(),
                   crs: modis, scale: scale, maxPixels: 1e13, tileScale: 4});
};
var annual = function (country) {                             // one row a year, hectares by stratum and Gg CO2-eq
  var per = strata.map(function (s) { return s.fuel * (s.ch4 * gwp.ch4 + s.n2o * gwp.n2o) / 1e6; });
  return ee.FeatureCollection(ee.List.sequence(first, last).map(function (y) {
    var groups = ee.List(ee.Dictionary(totals(country, y)).get('groups'));
    var ha = ee.Dictionary(groups.iterate(function (g, acc) {
      g = ee.Dictionary(g);
      return ee.Dictionary(acc).set(ee.Number(g.get('stratum')).format('%d'), g.get('sum'));
    }, ee.Dictionary({'0': 0, '1': 0, '2': 0, '3': 0, '4': 0, '5': 0})));
    var co2eq = ee.List([1, 2, 3, 4, 5]).iterate(function (k, acc) {
      k = ee.Number(k);
      return ee.Number(acc).add(ee.Number(ha.get(k.format('%d'))).multiply(ee.List(per).get(k.subtract(1))));
    }, 0);
    return ee.Feature(null, ha.set('year', y).set('co2eq_Gg', co2eq));
  }));
};

// National Figures, Gg of biomass and of each gas from the burned hectares of each stratum
var figures = function (groups) {
  var ha = {0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0};
  groups.forEach(function (g) { ha[g.stratum] = g.sum; });
  var total = {ha: 0, dm: 0, ch4: 0, n2o: 0, eq: 0, co2: 0};
  var rows = strata.map(function (s, i) {
    var r = {name: s.name, ha: ha[i + 1]};
    r.dm = r.ha * s.fuel / 1000;                               // t DM to Gg DM
    r.ch4 = r.dm * s.ch4 / 1000; r.n2o = r.dm * s.n2o / 1000;  // Gg DM x g per kg to Gg
    r.eq = r.ch4 * gwp.ch4 + r.n2o * gwp.n2o;
    r.co2 = r.dm * s.co2 / 1000;
    for (var k in total) total[k] += r[k];
    return r;
  });
  return {rows: rows, total: total, other: ha[0]};
};

// Map Render
var fmt = function (x, d) {                                   // thousands separated, d decimals
  var s = Number(x).toFixed(d).split('.');
  s[0] = s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return s.join('.');
};
var row = function (w) { return ui.Panel(w, ui.Panel.Layout.flow('horizontal')); };
var head = function (t) { return ui.Label(t, {fontWeight: 'bold', margin: '8px 0 4px'}); };
var visFuel = {min: 0, max: 45, palette: ['FFFF00', 'FF9900', 'FF0000', 'FF00FF']};
var visCo2 = {min: 0, max: 11, palette: ['FFFF00', 'FF9900', 'FF0000', 'FF00FF']};
var visStrata = {min: 1, max: 5, palette: strata.map(function (s) { return s.colour; })};
var current = {country: null, name: null, year: null, stratum: null, fire: null};
var ticket = 0;                                               // ignores answers to an earlier choice

Map.setOptions('HYBRID');
Map.style().set('cursor', 'crosshair');
var dot = ui.Map.Layer(ee.Image(), {}, 'Clicked cell', false);

// Map Panel, country and year, the national table and the yearly chart
var panel = ui.Panel({style: {width: '400px', padding: '8px'}});
ui.root.insert(0, panel);
panel.add(ui.Label('Fire emissions by country', {fontWeight: 'bold', fontSize: '20px', margin: '4px 8px'}));
panel.add(ui.Label('IPCC Tier 1 estimate from MODIS burned area, MODIS land cover and the IPCC default ' +
  'fuel consumption and emission factors, following the four chapters of the ebook.', {margin: '4px 8px'}));
panel.add(ui.Label('Read the ebook', {margin: '0 8px 8px'}, 'https://seamusrobertmurphy.github.io/ipcc-wildfire-emissions/'));
var years = [];
for (var y = last; y >= first; y--) years.push(String(y));
var countrySelect = ui.Select({placeholder: 'Loading countries', style: {stretch: 'horizontal'}});
var yearSelect = ui.Select({items: years, value: String(start.year)});
panel.add(row([ui.Label('Country', {width: '60px', margin: '14px 4px'}), countrySelect]));
panel.add(row([ui.Label('Year', {width: '60px', margin: '14px 4px'}), yearSelect]));
var results = ui.Panel();
var charts = ui.Panel();
panel.add(results).add(charts);

var table = function (groups) {
  var f = figures(groups), t = f.total;
  var rows = [['Fire stratum', 'Burned (ha)', 'Biomass (Gg DM)', 'CH4 (Gg)', 'N2O (Gg)', 'CO2-eq (Gg)']];
  f.rows.forEach(function (r) { rows.push([r.name, fmt(r.ha, 0), fmt(r.dm, 1), fmt(r.ch4, 3), fmt(r.n2o, 4), fmt(r.eq, 1)]); });
  rows.push(['Total', fmt(t.ha, 0), fmt(t.dm, 1), fmt(t.ch4, 3), fmt(t.n2o, 4), fmt(t.eq, 1)]);
  return {rows: rows, other: f.other, co2: t.co2};
};

var update = function () {
  var name = countrySelect.getValue(), y = Number(yearSelect.getValue());
  if (!name) return;
  var mine = ++ticket;
  var country = gaul.filter(ee.Filter.eq('ADM0_NAME', name));
  var lc = landCover(y), stratum = stratify(lc), fire = burned(y), mask = inside(country);
  current = {country: country, name: name, year: y, stratum: stratum, fire: fire, lc: lc};
  Map.layers().reset([
    ui.Map.Layer(stratum.selfMask().updateMask(mask), visStrata, 'Fuel strata ' + y, false),
    ui.Map.Layer(fire.updateMask(mask), {palette: ['FF0000']}, 'Burned area ' + y),
    ui.Map.Layer(fuelOf(stratum, fire).updateMask(mask), visFuel, 'Fuel consumption ' + y + ' (t DM per ha)', false),
    ui.Map.Layer(co2eqOf(stratum, fire).updateMask(mask), visCo2, 'CH4 and N2O ' + y + ' (t CO2-eq per ha)', false),
    ui.Map.Layer(ee.Image().byte().paint(country, 1, 2), {palette: ['FFFFFF']}, name),
    dot
  ]);
  Map.centerObject(country);
  charts.clear().add(ui.Button({label: 'Chart ' + first + ' to ' + last, onClick: chart}));
  results.clear().add(ui.Label('Computing ' + name + ', ' + y, {color: '777777', margin: '8px'}));
  totals(country, y).evaluate(function (r, err) {
    if (mine !== ticket) return;
    results.clear();
    if (err) return results.add(ui.Label(err, {color: 'red', margin: '8px'}));
    var t = table(r.groups);
    results.add(head(name + ', ' + y));
    results.add(ui.Chart(t.rows, 'Table', {allowHtml: true}));
    results.add(ui.Label('Other burned land, in no Tier 1 stratum, ' + fmt(t.other, 0) + ' ha', {margin: '4px 8px'}));
    results.add(ui.Label('Forest CO2, reported as a carbon stock change, ' + fmt(t.co2, 1) + ' Gg', {margin: '0 8px'}));
  });
};

var chart = function () {                                   // one year at a time, the server refuses 25 sums at once
  var mine = ticket, name = current.name, country = current.country, y = first;
  var area = [['Year'].concat(strata.map(function (s) { return s.name; }))];
  var gas = [['Year', 'CH4 and N2O']];
  var status = ui.Label('', {color: '777777', margin: '8px'});
  charts.clear().add(status);
  var draw = function () {
    charts.clear();
    charts.add(ui.Chart(area, 'ColumnChart', {title: 'Burned area, ' + name + ' (ha)', isStacked: true,
      legend: {position: 'bottom'}, colors: strata.map(function (s) { return '#' + s.colour; })}));
    charts.add(ui.Chart(gas, 'LineChart', {title: 'Emissions, ' + name + ' (Gg CO2-eq)',
      legend: {position: 'none'}, colors: ['#FF0000'], pointSize: 4}));
  };
  var next = function () {
    if (mine !== ticket) return;
    if (y > last) return draw();
    status.setValue('Computing ' + y + ' for ' + name);
    var yr = y;
    totals(country, yr).evaluate(function (r, err) {
      if (mine !== ticket) return;
      if (err) return charts.clear().add(ui.Label(yr + ', ' + err, {color: 'red', margin: '8px'}));
      var f = figures(r.groups);
      area.push([String(yr)].concat(f.rows.map(function (q) { return q.ha; })));
      gas.push([String(yr), f.total.eq]);
      y++;
      next();
    });
  };
  next();
};

// Map Legend
var bar = function (v, unit) {                               // colour bar from min to max
  return [ui.Thumbnail({image: ee.Image.pixelLonLat().select(0), style: {stretch: 'horizontal', maxHeight: '14px', margin: '0'},
                        params: {bbox: [0, 0, 1, 0.1], dimensions: '160x12', min: 0, max: 1, palette: v.palette}}),
          row([ui.Label(v.min + unit, {margin: '0'}), ui.Label(v.max + unit, {margin: '0', textAlign: 'right', stretch: 'horizontal'})])];
};
var swatch = function (c, n) {
  return row([ui.Label('', {backgroundColor: '#' + c, padding: '7px', margin: '2px 6px 2px 0'}), ui.Label(n, {margin: '2px 0'})]);
};
var legend = ui.Panel({style: {position: 'top-right', width: '210px', padding: '4px 8px 8px'}});
legend.add(head('Burned area')).add(swatch('FF0000', 'Burn dated to within 20 days'));
legend.add(head('Fuel strata'));
strata.forEach(function (s) { legend.add(swatch(s.colour, s.name)); });
legend.add(head('Fuel consumption, t DM per ha')).add(ui.Panel(bar(visFuel, '')));
legend.add(head('CH4 and N2O, t CO2-eq per ha')).add(ui.Panel(bar(visCo2, '')));
legend.add(ui.Label('Code for this map', {margin: '8px 0 0'}, 'https://code.earthengine.google.com/?scriptPath=users/MurphyS/ipcc-fires:fire-emissions-by-country'));
Map.add(legend);

// Map Inspector, click any cell to read its values for the chosen year
var igbp = ['Evergreen needleleaf forest', 'Evergreen broadleaf forest', 'Deciduous needleleaf forest',
  'Deciduous broadleaf forest', 'Mixed forest', 'Closed shrubland', 'Open shrubland', 'Woody savanna', 'Savanna',
  'Grassland', 'Permanent wetland', 'Cropland', 'Urban', 'Cropland and natural vegetation mosaic',
  'Snow and ice', 'Barren', 'Water'];
var info = ui.Panel({style: {position: 'bottom-right', width: '280px', padding: '4px 8px', shown: false}});
var ring = {color: 'FFFFFF', pointSize: 8, pointShape: 'circle', width: 2, fillColor: '00000000'};
var line = function (k, v) { return row([ui.Label(k, {fontFamily: 'monospace', width: '70px', margin: '1px 0'}), ui.Label(v, {margin: '1px 0'})]); };
Map.add(info);
Map.onClick(function (p) {
  if (!current.stratum) return;
  var pt = ee.Geometry.Point(p.lon, p.lat);
  dot.setEeObject(ee.FeatureCollection([ee.Feature(pt)]).style(ring)).setShown(true);
  info.clear().add(ui.Label('Reading the cell', {color: '777777'})).style().set('shown', true);
  current.lc.rename('igbp').addBands(current.stratum).addBands(current.fire.unmask(0))
    .addBands(fuelOf(current.stratum, current.fire)).addBands(co2eqOf(current.stratum, current.fire))
    .reduceRegion({reducer: ee.Reducer.first(), geometry: pt, crs: modis, scale: scale})
    .evaluate(function (v, err) {
      info.clear().add(row([ui.Label(p.lat.toFixed(4) + ', ' + p.lon.toFixed(4), {fontWeight: 'bold', stretch: 'horizontal', margin: '6px 0'}),
        ui.Button('Close', function () { info.style().set('shown', false); dot.setShown(false); })]));
      if (err || v.igbp === null) return info.add(ui.Label(err || 'No land cover here'));
      info.add(line('land', v.igbp + ', ' + igbp[v.igbp - 1]));
      info.add(line('stratum', v.stratum === 0 ? 'none, no Tier 1 default' : strata[v.stratum - 1].name));
      info.add(line('burned', v.burned === 1 ? 'yes, in ' + current.year : 'no, in ' + current.year));
      if (v.burned === 1 && v.stratum > 0) {
        info.add(line('fuel', fmt(v.fuel, 1) + ' t DM per ha'));
        info.add(line('emission', fmt(v.co2eq, 2) + ' t CO2-eq per ha'));
      }
    });
});

countrySelect.onChange(update);
yearSelect.onChange(update);
gaul.aggregate_array('ADM0_NAME').distinct().sort().evaluate(function (names) {
  countrySelect.items().reset(names);
  countrySelect.setPlaceholder('Choose a country');
  countrySelect.setValue(start.country);                       // runs the first update
});

// Export, the starting country's yearly figures as a table, run from the Tasks tab
Export.table.toDrive({collection: annual(gaul.filter(ee.Filter.eq('ADM0_NAME', start.country))),
                      description: 'fire_emissions_' + start.country + '_' + first + '_' + last, fileFormat: 'CSV'});
