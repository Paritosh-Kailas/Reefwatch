import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  MapContainer,
  TileLayer,
  Circle,
  CircleMarker,
  Marker,
  Pane,
  Popup,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import axiosInstance from '../../api/axiosInstance';
import { getDetectionMap } from '../../api/detectionApi';
import { getCommunityCorals, getPollutionMap } from '../../api/pollutionApi';
import { getSpeciesCatalogDetail } from '../../api/speciesApi';
import CoralReefLayer from './CoralReefLayer';

const REFRESH_MS = 90_000; // 90 seconds; paused when tab is hidden
const KEEP_ALIVE_MS = 10 * 60 * 1000; // 10 min lightweight health ping

const HEALTH_BADGE = {
  healthy: '#22c55e',
  bleached: '#facc15',
  diseased: '#f97316',
  dead: '#ef4444',
};

const coralPhotoIcon = (health) =>
  L.divIcon({
    className: 'community-coral-marker',
    html: `<div style="width:24px;height:24px;border-radius:9999px;background:${
      HEALTH_BADGE[health] || '#2dd4bf'
    };border:2.5px solid #fff;display:flex;align-items:center;justify-content:center;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,.55)">📷</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });

function scoreColor(score) {
  const stops = [
    [242, 208, 107],
    [255, 154, 77],
    [255, 77, 94],
  ];
  const t = Math.min(Math.max(Number(score) / 100, 0), 1) * 2;
  const index = Math.min(Math.floor(t), 1);
  const [a, b] = [stops[index], stops[index + 1]];
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * (t - index))).join(',')})`;
}

const coordLabel = (h) =>
  `${Math.abs(h.lat).toFixed(1)}°${h.lat >= 0 ? 'N' : 'S'}, ${Math.abs(h.lng).toFixed(1)}°${h.lng >= 0 ? 'E' : 'W'}`;

function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (target && Number.isFinite(target.lat) && Number.isFinite(target.lng)) {
      map.flyTo([target.lat, target.lng], target.zoom || 5, { duration: 1.1 });
    }
  }, [target, map]);
  return null;
}

function MapLifecycle({ onZoomChange }) {
  const map = useMap();
  useEffect(() => {
    const fixSize = () => map.invalidateSize();
    const timer = setTimeout(fixSize, 150);
    window.addEventListener('resize', fixSize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', fixSize);
    };
  }, [map]);

  useMapEvents({
    zoomend: () => onZoomChange(map.getZoom()),
  });

  return null;
}

async function fetchWithRetry(fn, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
      }
    }
  }
  throw lastErr;
}

export default function MarineMapView({ className = 'h-[680px]' }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const speciesFilter = searchParams.get('species') || '';

  const [hotspots, setHotspots] = useState([]);
  const [totalReadings, setTotalReadings] = useState(0);
  const [serverAvgScore, setServerAvgScore] = useState(0);
  const [zoom, setZoom] = useState(2);

  const [reefBelt, setReefBelt] = useState(true);
  const [minScore, setMinScore] = useState(0);
  const [selected, setSelected] = useState(null);

  const [loading, setLoading] = useState(true);
  const [wakingServer, setWakingServer] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [sourceNote, setSourceNote] = useState('');
  const [fetchError, setFetchError] = useState('');

  // Layer toggles & mobile panel
  const [showMicroplastics, setShowMicroplastics] = useState(true);
  const [showReefs, setShowReefs] = useState(true);
  const [showCommunityPhotos, setShowCommunityPhotos] = useState(true);
  const [highlightNearPollution, setHighlightNearPollution] = useState(true);
  const [reefStatus, setReefStatus] = useState({ loading: false, count: 0, zoomHint: false, error: '' });
  const [panelOpen, setPanelOpen] = useState(true);

  const [communityCorals, setCommunityCorals] = useState([]);
  const [detectionScans, setDetectionScans] = useState([]);
  const [speciesOccurrences, setSpeciesOccurrences] = useState([]);
  const [tileFallback, setTileFallback] = useState(false);
  const tileErrCount = useRef(0);

  const load = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setFetchError('');
      const slowTimer = setTimeout(() => setWakingServer(true), 2500);

      try {
        const response = await fetchWithRetry(() =>
          getPollutionMap({
            reefBelt,
            zoom,
            ...(forceRefresh ? { refresh: 'true' } : {}),
          })
        );
        const data = response?.data ?? response;
        if (!Array.isArray(data?.hotspots)) {
          throw new Error('Unexpected response format from pollution API');
        }

        setHotspots(data.hotspots);
        setTotalReadings(Number(data.totalReadings) || 0);
        setServerAvgScore(Number(data.avgScore) || 0);
        setLastUpdated(data.fetchedAt ? new Date(data.fetchedAt) : new Date());
        setSourceNote(
          data.sourceNote ||
            'Archived field observations fetched from NOAA NCEI Marine Microplastics (Accession 0306475, not live sensors).'
        );
      } catch (err) {
        const msg =
          err.response?.data?.message ||
          err.message ||
          'Unable to reach the Reefwatch backend.';
        setFetchError(`Failed to load NOAA microplastics data (${msg}).`);
      } finally {
        clearTimeout(slowTimer);
        setWakingServer(false);
        setLoading(false);
      }
    },
    [reefBelt, zoom]
  );

  const loadCommunityCorals = useCallback(async () => {
    try {
      const { data } = await getCommunityCorals(speciesFilter ? { species: speciesFilter } : {});
      if (Array.isArray(data?.data)) {
        setCommunityCorals(data.data);
      }
    } catch {
      // Community photos layer will remain empty if unavailable
    }
  }, [speciesFilter]);

  const loadDetectionScans = useCallback(async () => {
    try {
      const response = await getDetectionMap();
      const scans = response?.data?.data ?? [];
      setDetectionScans(Array.isArray(scans) ? scans : []);
    } catch (error) {
      console.warn('AI scan map data unavailable.', error);
      setDetectionScans([]);
    }
  }, []);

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
      .then(({ data }) => setSpeciesOccurrences(data?.data?.occurrences || []))
      .catch(() => setSpeciesOccurrences([]));
  }, [searchParams, speciesFilter]);

  useEffect(() => {
    load(false);
    loadCommunityCorals();
    loadDetectionScans();

    const pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        load(false);
        loadCommunityCorals();
        loadDetectionScans();
      }
    }, REFRESH_MS);

    const pingTimer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        axiosInstance.get('/health').catch(() => {});
      }
    }, KEEP_ALIVE_MS);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        load(false);
        loadCommunityCorals();
        loadDetectionScans();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(pollTimer);
      clearInterval(pingTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [load, loadCommunityCorals, loadDetectionScans]);

  const shown = useMemo(
    () =>
      hotspots.filter(
        (h) =>
          Number(h.score) >= minScore &&
          (!reefBelt || (h.lat >= -32 && h.lat <= 32))
      ),
    [hotspots, minScore, reefBelt]
  );

  const avgScore = useMemo(() => {
    if (!shown.length) return 0;
    if (minScore === 0 && serverAvgScore > 0) return serverAvgScore;
    return Math.round(shown.reduce((s, h) => s + (Number(h.score) || 0), 0) / shown.length);
  }, [shown, minScore, serverAvgScore]);

  const filteredReadingsCount = useMemo(
    () => (minScore === 0 && totalReadings > 0 ? totalReadings : shown.reduce((s, h) => s + (Number(h.count) || 0), 0)),
    [shown, minScore, totalReadings]
  );

  return (
    <div className={`relative h-[680px] w-full overflow-hidden rounded-2xl border border-teal-900/40 bg-[#06222a] ${className}`}>
      <MapContainer
        center={[10, 90]}
        zoom={2}
        minZoom={2}
        worldCopyJump
        zoomControl={false}
        className="h-full w-full bg-[#06222a]"
      >
        <MapLifecycle onZoomChange={setZoom} />
        <FlyTo target={selected} />

        {/* Basemap with fallback */}
        {!tileFallback ? (
          <TileLayer
            attribution='Tiles &copy; <a href="https://www.esri.com">Esri</a>, Garmin, GEBCO, NOAA NGDC'
            url="https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}"
            maxZoom={18}
            keepBuffer={4}
            eventHandlers={{
              tileerror: () => {
                tileErrCount.current += 1;
                if (tileErrCount.current >= 6) setTileFallback(true);
              },
            }}
          />
        ) : (
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            maxZoom={18}
          />
        )}

        {/* Dedicated panes with explicit z-index ordering */}
        <Pane name="reefPane" style={{ zIndex: 400 }} />
        <Pane name="hotspotsPane" style={{ zIndex: 650 }} />
        <Pane name="communityPane" style={{ zIndex: 660 }} />
        <Pane name="speciesPane" style={{ zIndex: 670 }} />
        <Pane name="detectionPane" style={{ zIndex: 680 }} />

        {/* Layer 1: Coral Reefs (UNEP-WCMC / WRI / TNC / WorldFish) */}
        <CoralReefLayer
          enabled={showReefs}
          pane="reefPane"
          highlightNearPollution={highlightNearPollution}
          highPollutionSpots={shown}
          onStatusChange={setReefStatus}
        />

        {/* Layer 2a: Microplastics glow halos (kept outside MarkerClusterGroup) */}
        {showMicroplastics &&
          shown.slice(0, 400).map((h) => {
            const color = scoreColor(h.score);
            return (
              <Circle
                key={`halo-${h.id}`}
                pane="hotspotsPane"
                center={[h.lat, h.lng]}
                radius={75_000 + Number(h.score) * 2_000}
                pathOptions={{ stroke: false, fillColor: color, fillOpacity: 0.14 }}
                interactive={false}
              />
            );
          })}

        {/* Layer 2b: Clustered Microplastics Hotspot Markers */}
        {showMicroplastics && shown.length > 0 && (
          <MarkerClusterGroup chunkedLoading maxClusterRadius={45}>
            {shown.map((h) => {
              const color = scoreColor(h.score);
              return (
                <CircleMarker
                  key={h.id}
                  pane="hotspotsPane"
                  center={[h.lat, h.lng]}
                  radius={5 + Number(h.score) / 22}
                  pathOptions={{
                    color: '#ffffff',
                    weight: 1.5,
                    fillColor: color,
                    fillOpacity: 0.92,
                  }}
                  eventHandlers={{ click: () => setSelected(h) }}
                >
                  <Tooltip direction="top" offset={[0, -4]}>
                    <span className="font-semibold">{h.name}</span>
                    <br />
                    <span className="text-xs text-slate-500">
                      {h.concentrationClass || h.pollutionSeverity} · {coordLabel(h)}
                    </span>
                  </Tooltip>
                  <Popup closeButton={false} minWidth={220}>
                    <div className="text-slate-800">
                      <h3 className="text-sm font-bold">{h.name}</h3>
                      <p className="text-xs text-slate-500">
                        {h.location || 'Global Ocean'} · {coordLabel(h)}
                      </p>
                      <p className="mt-1 text-xs font-semibold" style={{ color }}>
                        {h.concentrationClass || h.pollutionSeverity} — Class Score {h.score}/100
                      </p>
                      <div className="my-2 h-1.5 rounded bg-slate-200">
                        <div
                          className="h-full rounded"
                          style={{ width: `${Math.min(Math.max(Number(h.score), 0), 100)}%`, background: color }}
                        />
                      </div>
                      <p className="text-xs text-slate-600">
                        {h.count || 1} NOAA reading{h.count === 1 ? '' : 's'}
                        {h.measurement != null && h.unit ? ` · ${h.measurement} ${h.unit}` : ''}
                      </p>
                      {(h.medium || h.method) && (
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {[h.medium, h.method].filter(Boolean).join(' · ')}
                        </p>
                      )}
                      {h.latestDate && (
                        <p className="text-[11px] text-slate-500">Latest sample: {h.latestDate}</p>
                      )}
                      {h.shortReference && (
                        <p className="mt-1 text-[11px] text-slate-500">
                          Source:{' '}
                          {h.accessionLink ? (
                            <a href={h.accessionLink} target="_blank" rel="noreferrer" className="text-teal-700 underline">
                              {h.shortReference}
                            </a>
                          ) : (
                            h.shortReference
                          )}
                        </p>
                      )}
                    </div>
                  </Popup>
                </CircleMarker>
              );
            })}
          </MarkerClusterGroup>
        )}

        {/* Layer 3: Community Coral Photo Markers */}
        {showCommunityPhotos && communityCorals.length > 0 && (
          <MarkerClusterGroup chunkedLoading>
            {communityCorals.map((obs) => (
              <Marker
                key={`obs-${obs.id}`}
                pane="communityPane"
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
                        loading="lazy"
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

        {/* Layer 4: OBIS Species Occurrences (when linked from Species Catalog) */}
        {speciesOccurrences.map((o, idx) => (
          <CircleMarker
            key={`obis-${idx}`}
            pane="speciesPane"
            center={[o.lat, o.lng]}
            radius={5}
            pathOptions={{ color: '#fff', weight: 1, fillColor: '#a855f7', fillOpacity: 0.85 }}
          >
            <Tooltip>
              🧬 {speciesFilter} · {o.country || 'OBIS'} {o.year ? `(${o.year})` : ''}
            </Tooltip>
          </CircleMarker>
        ))}

        {detectionScans
          .filter((scan) => !reefBelt || (scan.lat >= -32 && scan.lat <= 32))
          .map((scan) => {
            const topDetection = scan.detections?.[0];
            const confidence = Number(topDetection?.confidence);
            const bleaching = scan.analysisResults?.coralBleaching;
            const plastic = scan.analysisResults?.plastic;
            return (
              <CircleMarker
                key={scan._id}
                pane="detectionPane"
                center={[scan.lat, scan.lng]}
                radius={7 + (Number.isFinite(confidence) ? confidence * 5 : 0)}
                pathOptions={{
                  color: '#67e8f9',
                  weight: 2,
                  fillColor: '#22d3ee',
                  fillOpacity: 0.9,
                }}
              >
                <Popup closeButton={false} minWidth={220}>
                  <div>
                    <h3 className="text-sm font-bold text-sky-700">AI scan results</h3>
                    {topDetection && (
                      <p className="mt-1 text-sm">
                        <b>Species: {topDetection.label}</b>
                        {Number.isFinite(confidence) && ` · ${Math.round(confidence * 100)}%`}
                      </p>
                    )}
                    {bleaching && (
                      <div>
                        <p className="mt-1 text-sm">
                          <b>Bleaching:</b>{' '}
                          {bleaching.label === 'CORAL_BL' ? 'Bleached-coral class' : 'Healthy-coral class'}
                          {` · ${Math.round(bleaching.confidence * 100)}%`}
                        </p>
                        <p className="text-xs text-slate-500">Whole-image class; does not verify coral is present or map affected areas.</p>
                      </div>
                    )}
                    {plastic && (
                      <div className="mt-1 text-sm">
                        <b>Plastic:</b>
                        {plastic.detections.length === 0 ? (
                          <span> no plastic objects detected</span>
                        ) : (
                          plastic.detections.map((detection, index) => (
                            <p key={`${detection.label}-${index}`} className="mt-1">
                              {detection.label} · {Math.round(detection.confidence * 100)}%
                              {' · box '}
                              {[
                                detection.boundingBox.xMin,
                                detection.boundingBox.yMin,
                                detection.boundingBox.xMax,
                                detection.boundingBox.yMax,
                              ].map((coordinate) => Math.round(coordinate)).join(', ')} px
                            </p>
                          ))
                        )}
                      </div>
                    )}
                    {scan.imageUrl && (
                      <img src={scan.imageUrl} alt="Saved reef scan" className="mt-2 max-h-32 w-full rounded object-cover" />
                    )}
                    {scan.metadata?.depthMeters !== undefined && (
                      <p className="mt-1 text-xs text-slate-500">Depth: {scan.metadata.depthMeters} m</p>
                    )}
                  </div>
                </Popup>
              </CircleMarker>
            );
          })}
      </MapContainer>

      {/* Mobile sidebar toggle */}
      <button
        type="button"
        onClick={() => setPanelOpen((open) => !open)}
        aria-expanded={panelOpen}
        aria-controls="map-controls-sidebar"
        className="absolute right-3 top-3 z-[1001] rounded-full border border-teal-200/20 bg-[#071f26]/90 px-3 py-1.5 text-xs font-medium text-teal-100 backdrop-blur hover:border-teal-300 md:hidden"
      >
        {panelOpen ? 'Hide controls' : 'Map controls'}
      </button>

      {/* Sidebar */}
      <aside
        id="map-controls-sidebar"
        className={`${
          panelOpen ? 'flex' : 'hidden md:flex'
        } absolute left-3 top-3 z-[1000] max-h-[calc(100%-1.5rem)] w-72 flex-col overflow-hidden rounded-2xl border border-teal-200/15 bg-[#071f26]/92 text-slate-100 backdrop-blur`}
      >
        <div className="p-4">
          <h2 className="font-serif text-xl font-bold tracking-tight">Reef pollution map</h2>
          <p className="mt-1 text-xs text-teal-100/60">
            Brighter areas have higher microplastics concentration classes.
          </p>

          {wakingServer && (
            <p role="status" className="mt-2 rounded-lg bg-teal-900/50 px-2.5 py-1.5 text-[11px] text-teal-200">
              Waking up the server (cold start can take 30–60s)…
            </p>
          )}

          {fetchError ? (
            <div role="alert" className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/15 px-2.5 py-2 text-[11px] text-rose-200">
              <p>{fetchError}</p>
              <button
                type="button"
                onClick={() => load(true)}
                className="mt-1.5 rounded bg-rose-500/30 px-2 py-0.5 font-semibold text-white hover:bg-rose-500/50"
              >
                Retry
              </button>
            </div>
          ) : (
            sourceNote && (
              <p className="mt-2 rounded-lg bg-teal-900/40 px-2.5 py-1.5 text-[11px] text-teal-200/90">
                {sourceNote}
              </p>
            )
          )}

          {lastUpdated && !fetchError && (
            <p className="mt-1.5 text-[10px] text-teal-100/50">
              Last updated: {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </p>
          )}

          {detectionScans.length > 0 && (
            <p className="mt-2 rounded-lg bg-cyan-950/50 px-2 py-1 text-[11px] text-cyan-300">
              ◉ {detectionScans.length} AI scan{detectionScans.length === 1 ? '' : 's'} on map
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
        </div>

        {/* Statistics */}
        <div className="grid grid-cols-3 border-y border-teal-200/15 text-center">
          {[
            { label: 'hotspots', value: shown.length.toLocaleString() },
            { label: 'avg score', value: avgScore },
            { label: 'readings', value: filteredReadingsCount.toLocaleString() },
          ].map((stat, index, array) => (
            <div
              key={stat.label}
              className={`p-3 ${index < array.length - 1 ? 'border-r border-teal-200/15' : ''}`}
            >
              <b className="block font-serif text-lg">{stat.value}</b>
              <span className="text-[11px] text-teal-100/60">{stat.label}</span>
            </div>
          ))}
        </div>

        {/* Layers & Filters */}
        <div className="space-y-2.5 border-b border-teal-200/15 p-4">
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
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-400" aria-hidden="true" />
              Community coral photos ({communityCorals.length})
            </label>
            {showReefs && reefStatus.zoomHint && (
              <p className="text-[10px] text-teal-200/70">Zoom in (level 3+) to load coral reef polygons.</p>
            )}
            {showReefs && reefStatus.error && (
              <p className="text-[10px] text-rose-300">{reefStatus.error}</p>
            )}
          </div>

          <label className="flex cursor-pointer items-center gap-2 border-t border-teal-200/10 pt-2 text-xs">
            <input
              type="checkbox"
              checked={reefBelt}
              onChange={(e) => setReefBelt(e.target.checked)}
              className="accent-teal-300"
            />
            Reef belt only (32°N to 32°S)
          </label>

          <div>
            <label htmlFor="minScore" className="flex justify-between text-xs text-teal-100/60">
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
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="mt-1.5 w-full accent-teal-300"
            />
          </div>
        </div>

        {/* Hotspot list */}
        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {loading && hotspots.length === 0 && (
            <p className="p-3 text-xs text-teal-100/60">Loading NOAA NCEI hotspots…</p>
          )}
          {!loading && shown.length === 0 && !fetchError && (
            <p className="p-3 text-xs text-teal-100/60">
              No hotspots match the current filter — lower the minimum score slider or disable the reef belt filter.
            </p>
          )}
          {shown.slice(0, 60).map((h) => (
            <button
              key={h.id}
              type="button"
              onClick={() => setSelected({ ...h, zoom: Math.max(zoom, 5) })}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-teal-300/10 focus-visible:outline-none"
            >
              <span
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-bold text-[#1a0f08]"
                style={{ background: scoreColor(h.score) }}
              >
                {h.score}
              </span>
              <span className="min-w-0 text-sm leading-tight">
                <span className="block truncate">{h.name}</span>
                <small className="block text-xs text-teal-100/50">{h.count || 1} readings</small>
              </span>
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="border-t border-teal-200/15 px-4 py-2">
          <div className="flex justify-between">
            <span className="self-center text-[10px] text-teal-100/50">
              {filteredReadingsCount.toLocaleString()} readings shown
            </span>
            <button
              type="button"
              onClick={() => load(true)}
              disabled={loading}
              aria-label="Force refresh microplastics data"
              className="rounded-full border border-teal-200/20 px-3 py-1 text-xs hover:border-teal-300 disabled:opacity-40"
            >
              {loading ? 'Refreshing…' : 'Refresh'}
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
