import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CircleMarker, MapContainer, TileLayer, Tooltip } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { getSpeciesCatalogDetail } from '../api/speciesApi';

export default function SpeciesDetailPage() {
  const { aphiaId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const nameHint = searchParams.get('name') || '';

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    getSpeciesCatalogDetail(aphiaId, nameHint ? { name: nameHint } : {})
      .then(({ data }) => setDetail(data?.data || null))
      .catch(() => setError('Could not load species details from WoRMS/OBIS/GBIF.'))
      .finally(() => setLoading(false));
  }, [aphiaId, nameHint]);

  const centroid = useMemo(() => {
    const pts = detail?.occurrences || [];
    if (!pts.length) return { lat: 10, lng: 90 };
    const avgLat = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
    const avgLng = pts.reduce((s, p) => s + p.lng, 0) / pts.length;
    return { lat: Number(avgLat.toFixed(3)), lng: Number(avgLng.toFixed(3)) };
  }, [detail]);

  if (loading) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-16 text-center text-slate-400">
        Loading species taxonomy and OBIS distribution…
      </main>
    );
  }

  if (error || !detail) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-12 text-slate-100">
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6">
          <p className="text-rose-200">{error || 'Species not found.'}</p>
          <Link to="/species" className="mt-4 inline-block text-sm text-teal-300 hover:underline">
            ← Back to Species catalog
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 text-slate-100">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link to="/species" className="text-xs text-teal-300 hover:underline">
          ← Back to Species catalog
        </Link>
        <button
          type="button"
          onClick={() =>
            navigate(
              `/dashboard?species=${encodeURIComponent(detail.scientificName)}&lat=${centroid.lat}&lng=${centroid.lng}&zoom=3`
            )
          }
          className="rounded-full bg-teal-500 px-5 py-2 text-xs font-semibold text-[#042128] transition hover:bg-teal-400"
        >
          View on global map →
        </button>
      </div>

      {/* Header */}
      <section className="rounded-2xl border border-teal-900/50 bg-[#071f26] p-6">
        <h1 className="font-serif text-3xl font-bold italic text-teal-100">
          {detail.scientificName}
        </h1>
        {detail.authority && <p className="mt-1 text-sm text-slate-400">{detail.authority}</p>}
        {detail.commonNames?.length > 0 && (
          <p className="mt-2 text-sm capitalize text-teal-300">
            Common names: {detail.commonNames.join(', ')}
          </p>
        )}

        {/* Taxonomy Breadcrumb */}
        {detail.taxonomy?.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs text-slate-300">
            {detail.taxonomy.map((t, idx) => (
              <span key={`${t.rank}-${t.name}`} className="flex items-center gap-1.5">
                <span className="rounded bg-teal-950/90 px-2 py-0.5">
                  <span className="text-slate-500">{t.rank}:</span> {t.name}
                </span>
                {idx < detail.taxonomy.length - 1 && <span className="text-slate-600">›</span>}
              </span>
            ))}
          </div>
        )}

        {detail.description && (
          <p className="mt-4 text-sm leading-relaxed text-slate-300">{detail.description}</p>
        )}

        {/* Source links */}
        <div className="mt-5 flex flex-wrap gap-3 text-xs">
          {detail.sources?.worms && (
            <a href={detail.sources.worms} target="_blank" rel="noreferrer" className="rounded-full border border-teal-700/60 px-3 py-1 text-teal-200 hover:border-teal-400">
              WoRMS Record ↗
            </a>
          )}
          {detail.sources?.obis && (
            <a href={detail.sources.obis} target="_blank" rel="noreferrer" className="rounded-full border border-teal-700/60 px-3 py-1 text-teal-200 hover:border-teal-400">
              OBIS Distribution ↗
            </a>
          )}
          {detail.sources?.gbif && (
            <a href={detail.sources.gbif} target="_blank" rel="noreferrer" className="rounded-full border border-teal-700/60 px-3 py-1 text-teal-200 hover:border-teal-400">
              GBIF Species ↗
            </a>
          )}
        </div>
      </section>

      {/* Photos & OBIS Map */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-teal-900/50 bg-[#071f26] p-5">
          <h2 className="mb-3 font-serif text-lg font-bold text-teal-100">Reference photos (GBIF)</h2>
          {detail.images?.length > 0 ? (
            <div className="grid grid-cols-2 gap-3">
              {detail.images.map((img, i) => (
                <img
                  key={i}
                  src={img.url}
                  alt={`${detail.scientificName} reference ${i + 1}`}
                  className="h-36 w-full rounded-xl object-cover"
                />
              ))}
            </div>
          ) : (
            <div className="flex h-44 flex-col items-center justify-center rounded-xl bg-[#061a22] text-slate-400">
              <span className="text-4xl">🪸</span>
              <p className="mt-2 text-xs">No reference photos available from GBIF.</p>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-teal-900/50 bg-[#071f26] p-5">
          <h2 className="mb-1 font-serif text-lg font-bold text-teal-100">
            Global occurrences (OBIS)
          </h2>
          <p className="mb-3 text-xs text-slate-400">
            Showing {detail.occurrences?.length || 0} sampled coordinates of {detail.occurrencesTotal?.toLocaleString() || 0} total OBIS records.
          </p>
          <div className="h-64 overflow-hidden rounded-xl border border-teal-900/60">
            <MapContainer center={[centroid.lat, centroid.lng]} zoom={2} className="h-full w-full bg-[#06222a]">
              <TileLayer
                attribution="&copy; Esri"
                url="https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}"
              />
              {(detail.occurrences || []).map((o, idx) => (
                <CircleMarker
                  key={idx}
                  center={[o.lat, o.lng]}
                  radius={4}
                  pathOptions={{ color: '#fff', weight: 1, fillColor: '#2dd4bf', fillOpacity: 0.85 }}
                >
                  <Tooltip>
                    {o.country || 'Ocean'} {o.year ? `(${o.year})` : ''}
                  </Tooltip>
                </CircleMarker>
              ))}
            </MapContainer>
          </div>
        </section>
      </div>
    </main>
  );
}
