
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  MapContainer,
  TileLayer,
  Circle,
  CircleMarker,
  Marker,
  Popup,
  Tooltip,
  useMap,
} from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { getCommunityCorals, getPollutionMap } from '../../api/pollutionApi';
import { getSpeciesCatalogDetail } from '../../api/speciesApi';
import CoralReefLayer from './CoralReefLayer';

// ============================================================
// FALLBACK DATA
// ============================================================

const FALLBACK_HOTSPOTS = [
  { id: 1, name: 'Great Barrier Reef', location: 'Australia', lat: -18.29, lng: 147.70, score: 52, count: 7, scans: 0, pollutionSeverity: 'Moderate' },
  { id: 2, name: 'Coral Triangle – Raja Ampat', location: 'Indonesia', lat: -0.59, lng: 130.11, score: 18, count: 2, scans: 0, pollutionSeverity: 'Low' },
  { id: 3, name: 'Florida Keys Reef', location: 'USA', lat: 24.56, lng: -81.78, score: 72, count: 18, scans: 0, pollutionSeverity: 'Critical' },
  { id: 4, name: 'Mesoamerican Barrier Reef', location: 'Belize', lat: 17.25, lng: -87.55, score: 45, count: 9, scans: 0, pollutionSeverity: 'Moderate' },
  { id: 5, name: 'Red Sea Reef', location: 'Egypt', lat: 27.20, lng: 33.83, score: 28, count: 3, scans: 0, pollutionSeverity: 'Low' },
  { id: 6, name: 'Tubbataha Reef', location: 'Philippines', lat: 8.77, lng: 119.90, score: 21, count: 2, scans: 0, pollutionSeverity: 'Low' },
  { id: 7, name: 'Chagos Archipelago', location: 'British Indian Ocean', lat: -6.36, lng: 71.87, score: 5, count: 0, scans: 0, pollutionSeverity: 'Pristine' },
  { id: 8, name: 'Maldives Reefs', location: 'Maldives', lat: 3.20, lng: 73.22, score: 40, count: 8, scans: 0, pollutionSeverity: 'Moderate' },
  { id: 9, name: 'Palau Barrier Reef', location: 'Palau', lat: 7.34, lng: 134.48, score: 15, count: 1, scans: 0, pollutionSeverity: 'Low' },
  { id: 10, name: 'New Caledonia Reef', location: 'France (Pacific)', lat: -21.30, lng: 165.30, score: 30, count: 4, scans: 0, pollutionSeverity: 'Low' },
  { id: 11, name: 'Hawaii Reef Systems', location: 'USA', lat: 21.31, lng: -157.86, score: 50, count: 10, scans: 0, pollutionSeverity: 'Moderate' },
  { id: 12, name: 'Andaman Sea Reef', location: 'Thailand', lat: 7.95, lng: 98.34, score: 45, count: 11, scans: 0, pollutionSeverity: 'Moderate' },
  { id: 13, name: 'Gulf of Oman Reef', location: 'Oman', lat: 22.50, lng: 59.50, score: 32, count: 3, scans: 0, pollutionSeverity: 'Low' },
  { id: 14, name: 'Mayotte Lagoon', location: 'France (Indian Ocean)', lat: -12.83, lng: 45.17, score: 24, count: 3, scans: 0, pollutionSeverity: 'Low' },
  { id: 15, name: 'Bermuda Platform Reef', location: 'Bermuda', lat: 32.31, lng: -64.75, score: 70, count: 20, scans: 0, pollutionSeverity: 'Critical' },
  { id: 16, name: 'Ningaloo Reef', location: 'Australia', lat: -22.68, lng: 113.74, score: 10, count: 1, scans: 0, pollutionSeverity: 'Pristine' },
  { id: 17, name: 'Cocos Island Reef', location: 'Costa Rica', lat: 5.53, lng: -87.07, score: 20, count: 2, scans: 0, pollutionSeverity: 'Low' },
  { id: 18, name: 'Galapagos Marine Reserve', location: 'Ecuador', lat: -0.67, lng: -90.55, score: 25, count: 3, scans: 0, pollutionSeverity: 'Low' },
  { id: 19, name: 'Gulf of Mexico Reef', location: 'Mexico', lat: 19.43, lng: -89.13, score: 80, count: 25, scans: 0, pollutionSeverity: 'Critical' },
  { id: 20, name: 'Caribbean – Virgin Islands', location: 'US Virgin Islands', lat: 18.34, lng: -64.90, score: 75, count: 22, scans: 0, pollutionSeverity: 'Critical' },
  { id: 21, name: 'Spermonde Archipelago', location: 'Indonesia', lat: -5.01, lng: 119.33, score: 78, count: 30, scans: 0, pollutionSeverity: 'Critical' },
  { id: 22, name: 'Okinawa Reef', location: 'Japan', lat: 26.33, lng: 127.81, score: 42, count: 6, scans: 0, pollutionSeverity: 'Moderate' },
  { id: 23, name: 'Sri Lanka Reef', location: 'Sri Lanka', lat: 7.87, lng: 80.77, score: 50, count: 12, scans: 0, pollutionSeverity: 'Moderate' },
  { id: 24, name: 'Mozambique Channel Reef', location: 'Mozambique', lat: -17.27, lng: 35.54, score: 35, count: 4, scans: 0, pollutionSeverity: 'Low' },
  { id: 25, name: 'Comoros Reef', location: 'Comoros', lat: -11.65, lng: 43.33, score: 30, count: 3, scans: 0, pollutionSeverity: 'Low' },
];

const FALLBACK_TOTAL = FALLBACK_HOTSPOTS.reduce(
  (sum, hotspot) => sum + hotspot.count,
  0
);

// ============================================================
// DEMO DATA
// ============================================================

const DEMO_HOTSPOTS = [
  { id: 'demo-1', name: 'Jakarta Bay, Indonesia', lat: -6.0, lng: 106.8, score: 92, count: 14 },
  { id: 'demo-2', name: 'Visayan Sea, Philippines', lat: 10.3, lng: 123.9, score: 88, count: 11 },
  { id: 'demo-3', name: 'Kingston Harbour, Jamaica', lat: 17.9, lng: -76.8, score: 84, count: 7 },
  { id: 'demo-4', name: 'Persian Gulf, UAE', lat: 25.3, lng: 55.0, score: 82, count: 9 },
  { id: 'demo-5', name: 'Hainan Island, China', lat: 18.2, lng: 109.7, score: 79, count: 6 },
  { id: 'demo-6', name: 'Cancun, Mexico', lat: 21.2, lng: -86.8, score: 77, count: 8 },
  { id: 'demo-7', name: 'Gulf of Thailand', lat: 12.5, lng: 100.5, score: 74, count: 10 },
  { id: 'demo-8', name: 'Gulf of Mannar, India', lat: 9.0, lng: 79.1, score: 71, count: 5 },
  { id: 'demo-9', name: 'Florida Keys, USA', lat: 24.7, lng: -81.0, score: 70, count: 12 },
  { id: 'demo-10', name: 'Great Barrier Reef, Australia', lat: -18.3, lng: 147.0, score: 68, count: 16 },
  { id: 'demo-11', name: 'Malé Atoll, Maldives', lat: 4.2, lng: 73.5, score: 66, count: 6 },
  { id: 'demo-12', name: 'Santos, Brazil', lat: -24.0, lng: -46.3, score: 63, count: 4 },
  { id: 'demo-13', name: 'Hurghada, Red Sea', lat: 27.2, lng: 33.8, score: 60, count: 7 },
  { id: 'demo-14', name: 'Mombasa, Kenya', lat: -4.1, lng: 39.7, score: 57, count: 5 },
  { id: 'demo-15', name: 'Oahu, Hawaii', lat: 21.4, lng: -157.8, score: 50, count: 6 },
  { id: 'demo-16', name: 'Tuamotu, French Polynesia', lat: -17.5, lng: -145.0, score: 28, count: 3 },
];

const HEALTH_BADGE = {
  healthy: '#22c55e',
  bleached: '#facc15',
  diseased: '#f97316',
  dead: '#ef4444',
};

const coralPhotoIcon = (health) =>
  L.divIcon({
    className: 'community-coral-marker',
    html: `<div style="width:22px;height:22px;border-radius:9999px;background:${
      HEALTH_BADGE[health] || '#2dd4bf'
    };border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-size:11px;box-shadow:0 2px 6px rgba(0,0,0,.55)">📷</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });

const REFRESH_MS = 90_000; // 90 seconds; paused when tab is hidden

// ============================================================
// POLLUTION SCORE COLOR
// ============================================================

function scoreColor(score) {
  const stops = [
    [242, 208, 107],
    [255, 154, 77],
    [255, 77, 94],
  ];

  const t = Math.min(Math.max(Number(score) / 100, 0), 1) * 2;
  const index = Math.min(Math.floor(t), 1);
  const [a, b] = [stops[index], stops[index + 1]];

  return `rgb(${a
    .map((value, i) =>
      Math.round(value + (b[i] - value) * (t - index))
    )
    .join(',')})`;
}

// ============================================================
// COORDINATE LABEL - INCOMING VERSION
// ============================================================

const label = (hotspot) =>
  `${Math.abs(hotspot.lat).toFixed(0)}°${hotspot.lat >= 0 ? 'N' : 'S'}, ` +
  `${Math.abs(hotspot.lng).toFixed(0)}°${hotspot.lng >= 0 ? 'E' : 'W'}`;

// ============================================================
// MAP NAVIGATION
// ============================================================

function FlyTo({ target }) {
  const map = useMap();

  useEffect(() => {
    if (target && Number.isFinite(target.lat) && Number.isFinite(target.lng)) {
      map.flyTo([target.lat, target.lng], target.zoom || 5, {
        duration: 1.1,
      });
    }
  }, [target, map]);

  return null;
}

// ============================================================
// MAIN COMPONENT
// ============================================================

export default function MarineMapView({
  className = 'h-[680px]',
}) {
  // State initialized with fallback data

  const [hotspots, setHotspots] = useState(FALLBACK_HOTSPOTS);
  const [total, setTotal] = useState(FALLBACK_TOTAL);

  const [reefBelt, setReefBelt] = useState(true);
  const [minScore, setMinScore] = useState(0);
  const [selected, setSelected] = useState(null);

  const [loading, setLoading] = useState(false);
  const [usingFallback, setUsingFallback] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [sourceNote, setSourceNote] = useState('');
  const [fetchError, setFetchError] = useState('');

  // Phase 2: Multi-layer toggles & mobile collapsible panel
  const [showMicroplastics, setShowMicroplastics] = useState(true);
  const [showReefs, setShowReefs] = useState(true);
  const [showCommunityPhotos, setShowCommunityPhotos] = useState(true);
  const [highlightNearPollution, setHighlightNearPollution] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();
  const speciesFilter = searchParams.get('species') || '';

  const [reefStatus, setReefStatus] = useState({ loading: false, count: 0, zoomHint: false, error: '' });
  const [panelOpen, setPanelOpen] = useState(true);
  const [communityCorals, setCommunityCorals] = useState([]);
  const [speciesOccurrences, setSpeciesOccurrences] = useState([]);

  const loadCommunityCorals = useCallback(async () => {
    try {
      const { data } = await getCommunityCorals(speciesFilter ? { species: speciesFilter } : {});
      if (Array.isArray(data?.data)) {
        setCommunityCorals(data.data);
      }
    } catch {
      // Community photos optional; keep existing list
    }
  }, [speciesFilter]);

  // If navigated from Species Catalog ("View on global map"), zoom & load OBIS occurrences
  useEffect(() => {
    const qLat = Number(searchParams.get('lat'));
    const qLng = Number(searchParams.get('lng'));
    const qZoom = Number(searchParams.get('zoom')) || 4;
    if (Number.isFinite(qLat) && Number.isFinite(qLng) && (qLat !== 0 || qLng !== 0)) {
      setSelected({ lat: qLat, lng: qLng, zoom: qZoom });
    }
    if (!speciesFilter) {
      setSpeciesOccurrences([]);
      return;
    }
    getSpeciesCatalogDetail(0, { name: speciesFilter })
      .then(({ data }) => {
        setSpeciesOccurrences(data?.data?.occurrences || []);
      })
      .catch(() => setSpeciesOccurrences([]));
  }, [searchParams, speciesFilter]);

  // Fetch pollution data (forceRefresh=true bypasses server cache)
  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setFetchError('');

    try {
      const response = await getPollutionMap({
        reefBelt,
        ...(forceRefresh ? { refresh: 'true' } : {}),
      });
      const data = response?.data ?? response;

      let apiHotspots;

      if (Array.isArray(data?.hotspots)) {
        apiHotspots = data.hotspots;
      } else if (Array.isArray(data)) {
        apiHotspots = data;
      } else {
        throw new Error('Unexpected pollution API response');
      }

      if (apiHotspots.length > 0) {
        setHotspots(apiHotspots);

        const calculatedTotal = apiHotspots.reduce(
          (sum, hotspot) =>
            sum + (Number(hotspot.count) || 0),
          0
        );

        setTotal(
          Number(data?.totalReadings) || calculatedTotal
        );
        setLastUpdated(data?.fetchedAt ? new Date(data.fetchedAt) : new Date());
        setSourceNote(
          data?.sourceNote ||
            'Archived field observations fetched from NOAA NCEI Marine Microplastics (not live sensors).'
        );
        setUsingFallback(false);
      } else {
        setHotspots(FALLBACK_HOTSPOTS);
        setTotal(FALLBACK_TOTAL);
        setUsingFallback(true);
      }
    } catch (error) {
      console.warn(
        'Backend unavailable. Loading demo data.',
        error
      );
      setFetchError('Live API unreachable — showing local demo fallback.');
      setHotspots(DEMO_HOTSPOTS);
      setTotal(
        DEMO_HOTSPOTS.reduce(
          (sum, hotspot) => sum + hotspot.count,
          0
        )
      );
      setUsingFallback(true);
    } finally {
      setLoading(false);
    }
  }, [reefBelt]);

  // Initial load and visibility-aware automatic refresh
  useEffect(() => {
    load(false);
    loadCommunityCorals();

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        load(false);
        loadCommunityCorals();
      }
    }, REFRESH_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        load(false);
        loadCommunityCorals();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [load, loadCommunityCorals]);

  // Filter hotspots

  const shown = useMemo(
    () =>
      hotspots.filter(
        (hotspot) =>
          Number(hotspot.score) >= minScore &&
          (!reefBelt ||
            (hotspot.lat >= -32 && hotspot.lat <= 32))
      ),
    [hotspots, minScore, reefBelt]
  );

  // Average pollution score

  const avg = shown.length
    ? Math.round(
        shown.reduce(
          (sum, hotspot) =>
            sum + (Number(hotspot.score) || 0),
          0
        ) / shown.length
      )
    : 0;

  const shownReadings = shown.reduce(
    (sum, hotspot) =>
      sum + (Number(hotspot.count) || 0),
    0
  );

  // ==========================================================
  // RENDER
  // ==========================================================

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-teal-900/40 bg-[#06222a] ${className}`}
    >
      {/* MAP */}

      <MapContainer
        center={[10, 90]}
        zoom={3}
        minZoom={2}
        worldCopyJump
        zoomControl={false}
        className="h-full w-full bg-[#06222a]"
      >
        {/* ESRI Ocean Base Map */}

        <TileLayer
          attribution='Tiles &copy; <a href="https://www.esri.com">Esri</a>, Garmin, GEBCO, NOAA NGDC'
          url="https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}"
          maxZoom={18}
          keepBuffer={4}
        />

        <FlyTo target={selected} />

        {/* CORAL REEFS LAYER (UNEP-WCMC / WRI / TNC / WorldFish) */}
        <CoralReefLayer
          enabled={showReefs}
          highlightNearPollution={highlightNearPollution}
          highPollutionSpots={shown}
          onStatusChange={setReefStatus}
        />

        {/* HOTSPOT MARKERS */}

        {showMicroplastics && (
          <MarkerClusterGroup chunkedLoading>
          {shown.map((hotspot) => {
            const color = scoreColor(hotspot.score);
            const radius =
              90_000 + Number(hotspot.score) * 2_500;

            return (
              <Fragment key={hotspot.id}>
                {/* Outer glow */}

                <Circle
                  center={[hotspot.lat, hotspot.lng]}
                  radius={radius}
                  pathOptions={{
                    stroke: false,
                    fillColor: color,
                    fillOpacity: 0.1,
                  }}
                  interactive={false}
                />

                {/* Inner glow */}

                <Circle
                  center={[hotspot.lat, hotspot.lng]}
                  radius={radius * 0.45}
                  pathOptions={{
                    stroke: false,
                    fillColor: color,
                    fillOpacity: 0.2,
                  }}
                  interactive={false}
                />

                {/* Hotspot marker */}

                <CircleMarker
                  center={[hotspot.lat, hotspot.lng]}
                  radius={4 + Number(hotspot.score) / 25}
                  pathOptions={{
                    color: '#fff',
                    weight: 1.5,
                    fillColor: color,
                    fillOpacity: 1,
                  }}
                  eventHandlers={{
                    click: () => setSelected(hotspot),
                  }}
                >
                  <Tooltip direction="top" offset={[0, -4]}>
                    <span className="font-semibold">
                      {hotspot.name}
                    </span>
                    <br />
                    <span className="text-xs text-slate-500">
                      {label(hotspot)}
                    </span>
                  </Tooltip>

                  <Popup closeButton={false} minWidth={200}>
                    <div>
                      <h3 className="text-sm font-bold">
                        {hotspot.name}
                      </h3>

                      <p className="text-xs text-slate-500">
                        {hotspot.location || 'Unknown location'}
                        {' · '}
                        {label(hotspot)}
                      </p>

                      <p
                        className="mt-1 text-xs font-medium"
                        style={{ color }}
                      >
                        {hotspot.pollutionSeverity || 'Unknown'}
                        {' — Score '}
                        {hotspot.score}/100
                      </p>

                      <div className="my-2 h-1.5 rounded bg-slate-200">
                        <div
                          className="h-full rounded"
                          style={{
                            width: `${Math.min(
                              Math.max(Number(hotspot.score), 0),
                              100
                            )}%`,
                            background: color,
                          }}
                        />
                      </div>

                      <p className="text-xs text-slate-500">
                        {hotspot.count || 0} debris readings
                        {hotspot.scans > 0 &&
                          ` · ${hotspot.scans} from user scans`}
                      </p>
                    </div>
                  </Popup>
                </CircleMarker>
              </Fragment>
            );
          })}
          </MarkerClusterGroup>
        )}

        {/* OBIS OCCURRENCES FOR SELECTED SPECIES */}
        {speciesOccurrences.length > 0 &&
          speciesOccurrences.map((o, idx) => (
            <CircleMarker
              key={`obis-${idx}`}
              center={[o.lat, o.lng]}
              radius={5}
              pathOptions={{ color: '#fff', weight: 1, fillColor: '#a855f7', fillOpacity: 0.85 }}
            >
              <Tooltip>
                🧬 {speciesFilter} · {o.country || 'OBIS'} {o.year ? `(${o.year})` : ''}
              </Tooltip>
            </CircleMarker>
          ))}

        {/* COMMUNITY CORAL PHOTO MARKERS */}
        {showCommunityPhotos && communityCorals.length > 0 && (
          <MarkerClusterGroup chunkedLoading>
            {communityCorals.map((obs) => (
              <Marker
                key={`obs-${obs.id}`}
                position={[obs.lat, obs.lng]}
                icon={coralPhotoIcon(obs.health)}
              >
                <Tooltip direction="top">
                  📷 {obs.species_name || 'Coral observation'} ({obs.health})
                </Tooltip>
                <Popup minWidth={220}>
                  <div className="space-y-1.5 text-slate-800">
                    {obs.image_url && (
                      <img
                        src={obs.image_url}
                        alt={obs.species_name || 'Community coral observation'}
                        className="h-32 w-full rounded-lg object-cover"
                      />
                    )}
                    <p className="text-sm font-bold">{obs.species_name || 'Unidentified coral'}</p>
                    <p className="text-xs">
                      Health: <strong className="capitalize">{obs.health}</strong>
                      {obs.depth_m != null && ` · Depth: ${obs.depth_m}m`}
                    </p>
                    <p className="text-xs text-slate-500">
                      {obs.observation_date || ''} · By {obs.uploader_name || 'Community Diver'}
                    </p>
                    {obs.notes && <p className="text-xs text-slate-600">{obs.notes}</p>}
                  </div>
                </Popup>
              </Marker>
            ))}
          </MarkerClusterGroup>
        )}
      </MapContainer>

      {/* MOBILE COLLAPSE TOGGLE */}
      <button
        type="button"
        onClick={() => setPanelOpen((open) => !open)}
        aria-expanded={panelOpen}
        aria-controls="map-controls-sidebar"
        className="absolute right-3 top-3 z-[1001] rounded-full border border-teal-200/20 bg-[#071f26]/90 px-3 py-1.5 text-xs font-medium text-teal-100 backdrop-blur hover:border-teal-300 md:hidden"
      >
        {panelOpen ? 'Hide controls' : 'Map controls'}
      </button>

      {/* SIDEBAR */}

      <aside
        id="map-controls-sidebar"
        className={`${
          panelOpen ? 'flex' : 'hidden md:flex'
        } absolute left-3 top-3 z-[1000] max-h-[calc(100%-3rem)] w-72 flex-col overflow-hidden rounded-2xl border border-teal-200/15 bg-[#071f26]/90 text-slate-100 backdrop-blur`}
      >

        {/* Header */}

        <div className="p-4">
          <h2 className="font-serif text-xl font-bold tracking-tight">
            Reef pollution map
          </h2>

          <p className="mt-1 text-xs text-teal-100/60">
            Brighter areas have more pollution.
            Select one for details.
          </p>

          {usingFallback ? (
            <p className="mt-2 rounded-lg bg-amber-500/15 px-2.5 py-1.5 text-[11px] text-amber-200">
              {fetchError || 'Showing illustrative demo data — backend unavailable.'}
            </p>
          ) : (
            <p className="mt-2 rounded-lg bg-teal-900/40 px-2.5 py-1.5 text-[11px] text-teal-200/90">
              {sourceNote || 'Archived NOAA NCEI field observations (fetched live, not real-time sensors).'}
            </p>
          )}

          {lastUpdated && !usingFallback && (
            <p className="mt-1.5 text-[10px] text-teal-100/50">
              Last updated: {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </p>
          )}

          {speciesFilter && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-purple-400/30 bg-purple-500/15 px-2.5 py-1.5 text-[11px] text-purple-200">
              <span className="truncate italic">Species: {speciesFilter}</span>
              <button
                type="button"
                onClick={() => setSearchParams({})}
                className="shrink-0 font-semibold text-purple-100 hover:underline"
              >
                Clear
              </button>
            </div>
          )}

          {loading && (
            <p className="mt-1 text-[11px] text-teal-100/40">
              Refreshing...
            </p>
          )}
        </div>

        {/* Statistics */}

        <div className="grid grid-cols-3 border-y border-teal-200/15 text-center">
          {[
            { label: 'hotspots', value: shown.length },
            { label: 'avg score', value: avg },
            { label: 'readings', value: total.toLocaleString() },
          ].map((stat, index, array) => (
            <div
              key={stat.label}
              className={`p-3 ${
                index < array.length - 1
                  ? 'border-r border-teal-200/15'
                  : ''
              }`}
            >
              <b className="block font-serif text-xl">
                {stat.value}
              </b>

              <span className="text-[11px] text-teal-100/60">
                {stat.label}
              </span>
            </div>
          ))}
        </div>

        {/* Filters & Map Layers */}

        <div className="space-y-3 border-b border-teal-200/15 p-4">
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-300/80">
              Map layers
            </p>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={showMicroplastics}
                onChange={(e) => setShowMicroplastics(e.target.checked)}
                className="accent-teal-300"
              />
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-400" aria-hidden="true" />
              Microplastics hotspots (NOAA)
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={showReefs}
                onChange={(e) => setShowReefs(e.target.checked)}
                className="accent-teal-300"
              />
              <span className="inline-block h-2.5 w-2.5 rounded-sm bg-teal-400" aria-hidden="true" />
              Coral reefs (UNEP-WCMC)
              {reefStatus.loading && <span className="text-[10px] text-teal-300/70">…</span>}
            </label>
            {showReefs && (
              <label className="ml-5 flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={highlightNearPollution}
                  onChange={(e) => setHighlightNearPollution(e.target.checked)}
                  className="accent-rose-400"
                />
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-rose-500" aria-hidden="true" />
                Highlight reefs ≤50 km from high microplastics
              </label>
            )}
            <label className="flex cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={showCommunityPhotos}
                onChange={(e) => setShowCommunityPhotos(e.target.checked)}
                className="accent-teal-300"
              />
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-cyan-300" aria-hidden="true" />
              Community coral photos
            </label>
            {showReefs && reefStatus.zoomHint && (
              <p className="text-[10px] text-teal-200/70">Zoom in (level 3+) to load coral reef polygons.</p>
            )}
            {showReefs && reefStatus.error && (
              <p className="text-[10px] text-rose-300">{reefStatus.error}</p>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs pt-1 border-t border-teal-200/10">
            <input
              type="checkbox"
              checked={reefBelt}
              onChange={(event) =>
                setReefBelt(event.target.checked)
              }
              className="accent-teal-300"
            />
            Reef belt only (32°N to 32°S)
          </label>

          <div>
            <label
              htmlFor="minScore"
              className="flex justify-between text-xs text-teal-100/60"
            >
              <span>Minimum class score</span>
              <span>{minScore}</span>
            </label>

            <input
              id="minScore"
              type="range"
              min="0"
              max="90"
              step="5"
              value={minScore}
              onChange={(event) =>
                setMinScore(Number(event.target.value))
              }
              className="mt-2 w-full accent-teal-300"
            />
          </div>
        </div>

        {/* Hotspot list */}

        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {shown.length === 0 && (
            <p className="p-3 text-sm text-teal-100/60">
              Nothing at this score threshold — lower the
              slider to see more.
            </p>
          )}

          {shown.slice(0, 60).map((hotspot) => (
            <button
              key={hotspot.id}
              onClick={() => setSelected({ ...hotspot })}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-teal-300/10 focus-visible:outline-none"
            >
              <span
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-bold text-[#1a0f08]"
                style={{
                  background: scoreColor(hotspot.score),
                }}
              >
                {hotspot.score}
              </span>

              <span className="text-sm leading-tight">
                {hotspot.name}

                <small className="block text-xs text-teal-100/50">
                  {hotspot.count || 0} readings
                </small>
              </span>
            </button>
          ))}
        </div>

        {/* Footer & Attribution */}

        <div className="border-t border-teal-200/15 px-4 py-2">
          <div className="flex justify-between">
            <span className="self-center text-[10px] text-teal-100/50">
              {shownReadings.toLocaleString()} filtered readings
            </span>

            <button
              type="button"
              onClick={() => load(true)}
              disabled={loading}
              aria-label="Force refresh microplastics data"
              className="rounded-full border border-teal-200/20 px-3 py-1 text-xs hover:border-teal-300 disabled:opacity-40"
            >
              {loading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
          <p className="mt-1.5 text-[9px] leading-tight text-teal-100/40">
            Data: NOAA NCEI · UNEP-WCMC / WRI / TNC / WorldFish · WoRMS / OBIS / GBIF · Esri / OpenStreetMap
          </p>
        </div>
      </aside>
    </div>
  );
}
