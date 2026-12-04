import { useEffect, useMemo, useRef, useState } from 'react';
import { GeoJSON, useMap, useMapEvents } from 'react-leaflet';
import { getCoralReefsByBbox } from '../../api/pollutionApi';

const bboxCache = new Map();
const MAX_CLIENT_CACHE = 40;

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getFeatureRepresentativePoint(feature) {
  const geom = feature?.geometry;
  if (!geom?.coordinates) return null;
  if (geom.type === 'Polygon') {
    const ring = geom.coordinates[0];
    return ring?.[0] ? { lng: ring[0][0], lat: ring[0][1] } : null;
  }
  if (geom.type === 'MultiPolygon') {
    const ring = geom.coordinates[0]?.[0];
    return ring?.[0] ? { lng: ring[0][0], lat: ring[0][1] } : null;
  }
  return null;
}

export default function CoralReefLayer({
  enabled,
  pane = 'reefPane',
  highlightNearPollution,
  highPollutionSpots = [],
  onStatusChange,
}) {
  const map = useMap();
  const [geojson, setGeojson] = useState(null);
  const [renderKey, setRenderKey] = useState(0);
  const timerRef = useRef(null);

  const fetchViewportReefs = () => {
    if (!enabled) return;
    const zoom = map.getZoom();
    if (zoom < 3) {
      setGeojson(null);
      onStatusChange?.({ loading: false, count: 0, zoomHint: true, error: '' });
      return;
    }

    const b = map.getBounds();
    const bbox = [
      b.getWest().toFixed(2),
      b.getSouth().toFixed(2),
      b.getEast().toFixed(2),
      b.getNorth().toFixed(2),
    ].join(',');
    const cacheKey = `${bbox}|z${zoom}`;

    if (bboxCache.has(cacheKey)) {
      const cached = bboxCache.get(cacheKey);
      setGeojson(cached);
      setRenderKey((k) => k + 1);
      onStatusChange?.({
        loading: false,
        count: cached.features?.length || 0,
        zoomHint: false,
        error: '',
      });
      return;
    }

    onStatusChange?.({ loading: true, count: 0, zoomHint: false, error: '' });

    getCoralReefsByBbox({ bbox, zoom })
      .then(({ data }) => {
        if (bboxCache.size >= MAX_CLIENT_CACHE) {
          bboxCache.delete(bboxCache.keys().next().value);
        }
        bboxCache.set(cacheKey, data);
        setGeojson(data);
        setRenderKey((k) => k + 1);
        onStatusChange?.({
          loading: false,
          count: data.features?.length || 0,
          zoomHint: false,
          error: '',
        });
      })
      .catch(() => {
        onStatusChange?.({
          loading: false,
          count: 0,
          zoomHint: false,
          error: 'Could not load coral reef polygons for this area.',
        });
      });
  };

  useMapEvents({
    moveend: () => {
      if (!enabled) return;
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(fetchViewportReefs, 350);
    },
  });

  useEffect(() => {
    if (enabled) {
      fetchViewportReefs();
    } else {
      setGeojson(null);
      onStatusChange?.({ loading: false, count: 0, zoomHint: false, error: '' });
    }
    return () => clearTimeout(timerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  // Pre-filter high-class microplastics spots (score >= 70)
  const severeSpots = useMemo(
    () => highPollutionSpots.filter((s) => Number(s.score) >= 70),
    [highPollutionSpots]
  );

  if (!enabled || !geojson?.features?.length) return null;

  return (
    <GeoJSON
      key={`${renderKey}-${highlightNearPollution}-${severeSpots.length}`}
      pane={pane}
      data={geojson}
      style={(feature) => {
        if (highlightNearPollution && severeSpots.length > 0) {
          const pt = getFeatureRepresentativePoint(feature);
          if (pt) {
            const nearSevere = severeSpots.some(
              (s) =>
                Math.abs(s.lat - pt.lat) < 0.6 &&
                Math.abs(s.lng - pt.lng) < 0.6 &&
                haversineKm(s.lat, s.lng, pt.lat, pt.lng) <= 50
            );
            if (nearSevere) {
              return {
                color: '#fb7185',
                weight: 1.5,
                fillColor: '#f43f5e',
                fillOpacity: 0.45,
              };
            }
          }
        }
        return {
          color: '#2dd4bf',
          weight: 1,
          fillColor: '#14b8a6',
          fillOpacity: 0.28,
        };
      }}
      onEachFeature={(feature, layer) => {
        const props = feature.properties || {};
        const name = props.NAME || props.LOC_NAME || props.PARENT_NAME || 'Coral Reef Habitat';
        layer.bindTooltip(`🪸 ${name}`, { sticky: true });
      }}
    />
  );
}
