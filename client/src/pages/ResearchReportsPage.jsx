import { useCallback, useEffect, useState } from 'react';
import { MapContainer, Rectangle, TileLayer, useMapEvents } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import {
  deleteReport,
  downloadReportPdf,
  generateResearchReport,
  getAllReports,
  getReportById,
} from '../api/reportApi';
import { getDensityMap } from '../api/densityApi';

const REGION_PRESETS = [
  { label: 'St. Croix & Virgin Islands (USVI)', bbox: { west: -65.2, south: 17.5, east: -64.4, north: 18.5 } },
  { label: 'Florida Keys, USA', bbox: { west: -83.0, south: 24.3, east: -80.0, north: 25.6 } },
  { label: 'Great Barrier Reef (Central)', bbox: { west: 145.5, south: -20.0, east: 150.0, north: -16.0 } },
  { label: 'Coral Triangle — Raja Ampat', bbox: { west: 129.0, south: -2.0, east: 132.0, north: 1.0 } },
  { label: 'Northern Red Sea', bbox: { west: 32.5, south: 26.0, east: 35.5, north: 28.5 } },
];

function BboxMapController({ onBoundsChange }) {
  const map = useMapEvents({
    moveend: () => {
      const b = map.getBounds();
      onBoundsChange({
        west: Number(b.getWest().toFixed(2)),
        south: Number(b.getSouth().toFixed(2)),
        east: Number(b.getEast().toFixed(2)),
        north: Number(b.getNorth().toFixed(2)),
      });
    },
  });
  return null;
}

function BarRow({ label, value, max = 100, suffix = '%', color = 'bg-teal-400' }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (Number(value) / max) * 100)) : 0;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-slate-300">{label}</span>
        <span className="font-semibold text-teal-100">
          {value == null ? '-' : `${value}${suffix}`}
        </span>
      </div>
      <div className="h-2 rounded-full bg-teal-950">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function ResearchReportsPage() {
  const [regionLabel, setRegionLabel] = useState(REGION_PRESETS[0].label);
  const [bbox, setBbox] = useState(REGION_PRESETS[0].bbox);
  const [mapViewportBbox, setMapViewportBbox] = useState(REGION_PRESETS[0].bbox);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [title, setTitle] = useState('');

  const [densitySites, setDensitySites] = useState([]);
  const [savedReports, setSavedReports] = useState([]);
  const [activeReport, setActiveReport] = useState(null);

  const [generating, setGenerating] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState('');

  const loadSaved = useCallback(async () => {
    try {
      const { data } = await getAllReports();
      setSavedReports(data?.data || []);
    } catch {
      // ignore initial list error
    }
  }, []);

  useEffect(() => {
    loadSaved();
    getDensityMap({ limit: 30 })
      .then(({ data }) => setDensitySites(data?.data || []))
      .catch(() => {});
  }, [loadSaved]);

  const handlePreset = (label) => {
    const found = REGION_PRESETS.find((r) => r.label === label);
    if (found) {
      setRegionLabel(found.label);
      setBbox(found.bbox);
    }
  };

  const handleDensitySiteSelect = (siteId) => {
    const site = densitySites.find((s) => s.id === siteId);
    if (!site || site.lat == null || site.lng == null) return;
    setRegionLabel(`${site.name} (${site.location})`);
    setBbox({
      west: Number((site.lng - 0.5).toFixed(2)),
      south: Number((site.lat - 0.5).toFixed(2)),
      east: Number((site.lng + 0.5).toFixed(2)),
      north: Number((site.lat + 0.5).toFixed(2)),
    });
  };

  const handleGenerate = async (e) => {
    e.preventDefault();
    setGenerating(true);
    setError('');
    try {
      const { data } = await generateResearchReport({
        title: title.trim() || undefined,
        regionLabel: regionLabel.trim() || 'Selected Region',
        bbox,
        dateRange: {
          startDate: startDate || null,
          endDate: endDate || null,
        },
      });
      setActiveReport(data?.data || null);
      loadSaved();
    } catch (err) {
      setError(err.response?.data?.message || 'Report generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!activeReport?._id) return;
    setDownloadingPdf(true);
    try {
      const res = await downloadReportPdf(activeReport._id);
      const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `reefwatch-report-${String(activeReport._id).slice(-6)}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('Could not download PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await deleteReport(id);
      if (activeReport?._id === id) setActiveReport(null);
      loadSaved();
    } catch {
      setError('Could not delete report.');
    }
  };

  const sections = activeReport?.sections || {};

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 text-slate-100">
      <header className="mb-6">
        <p className="text-xs font-semibold uppercase tracking-[.2em] text-teal-300">
          Reefwatch · Synthesis
        </p>
        <h1 className="mt-1 font-serif text-3xl font-bold">Research report generator</h1>
        <p className="mt-1 text-sm text-slate-400">
          Generate a citable regional report from live NOAA NCEI microplastics, verified benthic surveys, community photos, OBIS species, and Coral Reef Watch thermal data.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left column: Builder + Saved Reports */}
        <div className="space-y-6">
          <form onSubmit={handleGenerate} className="space-y-4 rounded-2xl border border-teal-900/50 bg-[#071f26] p-5">
            <h2 className="font-serif text-lg font-bold text-teal-100">1. Configure region</h2>

            <div>
              <label htmlFor="preset-region" className="mb-1 block text-xs text-slate-400">
                Preset region
              </label>
              <select
                id="preset-region"
                value={REGION_PRESETS.some((p) => p.label === regionLabel) ? regionLabel : ''}
                onChange={(e) => handlePreset(e.target.value)}
                className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2 text-sm text-slate-100"
              >
                <option value="" disabled>Custom / selected site</option>
                {REGION_PRESETS.map((p) => (
                  <option key={p.label} value={p.label}>{p.label}</option>
                ))}
              </select>
            </div>

            {densitySites.length > 0 && (
              <div>
                <label htmlFor="density-site" className="mb-1 block text-xs text-slate-400">
                  Or pick a reef survey site
                </label>
                <select
                  id="density-site"
                  defaultValue=""
                  onChange={(e) => handleDensitySiteSelect(e.target.value)}
                  className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2 text-sm text-slate-100"
                >
                  <option value="" disabled>Select from density report…</option>
                  {densitySites.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} — {s.location}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-slate-400">
                <span>Bounding box map</span>
                <button
                  type="button"
                  onClick={() => {
                    setBbox(mapViewportBbox);
                    setRegionLabel('Custom map bounding box');
                  }}
                  className="text-teal-300 hover:underline"
                >
                  Use current map view
                </button>
              </div>
              <div className="h-44 overflow-hidden rounded-xl border border-teal-900/60">
                <MapContainer
                  center={[(bbox.south + bbox.north) / 2, (bbox.west + bbox.east) / 2]}
                  zoom={4}
                  className="h-full w-full bg-[#06222a]"
                >
                  <TileLayer
                    attribution="&copy; Esri"
                    url="https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}"
                  />
                  <BboxMapController onBoundsChange={setMapViewportBbox} />
                  <Rectangle
                    bounds={[
                      [bbox.south, bbox.west],
                      [bbox.north, bbox.east],
                    ]}
                    pathOptions={{ color: '#2dd4bf', weight: 2, fillOpacity: 0.15 }}
                  />
                </MapContainer>
              </div>
              <p className="mt-1 text-[11px] text-slate-500">
                W {bbox.west}, S {bbox.south} → E {bbox.east}, N {bbox.north}
              </p>
            </div>

            <div>
              <label htmlFor="report-title" className="mb-1 block text-xs text-slate-400">
                Report title (optional)
              </label>
              <input
                id="report-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={`Reefwatch Report — ${regionLabel}`}
                className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2 text-sm text-slate-100"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="start-date" className="mb-1 block text-xs text-slate-400">Start date</label>
                <input
                  id="start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="end-date" className="mb-1 block text-xs text-slate-400">End date</label>
                <input
                  id="end-date"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-1.5 text-xs text-slate-100"
                />
              </div>
            </div>

            {error && (
              <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-200">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={generating}
              className="w-full rounded-xl bg-teal-500 py-2.5 text-sm font-semibold text-[#042128] transition hover:bg-teal-400 disabled:opacity-50"
            >
              {generating ? 'Querying datasets & generating…' : 'Generate report'}
            </button>
          </form>

          {/* My Reports */}
          <section className="rounded-2xl border border-teal-900/50 bg-[#071f26] p-5">
            <h2 className="font-serif text-lg font-bold text-teal-100">My saved reports</h2>
            {savedReports.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">No saved reports yet.</p>
            ) : (
              <ul className="mt-3 divide-y divide-teal-900/40">
                {savedReports.map((rep) => (
                  <li key={rep._id} className="flex items-center justify-between gap-2 py-2.5">
                    <button
                      type="button"
                      onClick={() => getReportById(rep._id).then(({ data }) => setActiveReport(data.data))}
                      className="min-w-0 text-left hover:text-teal-300"
                    >
                      <span className="block truncate text-xs font-semibold text-teal-100">{rep.title}</span>
                      <span className="block text-[11px] text-slate-400">
                        {new Date(rep.generatedAt || rep.createdAt).toLocaleDateString()}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(rep._id)}
                      className="shrink-0 text-[11px] text-rose-300 hover:underline"
                    >
                      Delete
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* Right 2 columns: Report Preview */}
        <section className="lg:col-span-2">
          {!activeReport ? (
            <div className="flex h-full min-h-[420px] flex-col items-center justify-center rounded-2xl border border-teal-900/40 bg-[#071f26]/60 p-8 text-center">
              <span className="text-4xl" aria-hidden="true">📋</span>
              <h2 className="mt-3 font-serif text-xl font-bold text-teal-100">No report selected</h2>
              <p className="mt-2 max-w-md text-sm text-slate-400">
                Choose a region on the left and click <strong>Generate report</strong>, or reopen one of your saved reports.
              </p>
            </div>
          ) : (
            <article className="space-y-6 rounded-2xl border border-teal-900/50 bg-[#071f26] p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-teal-900/50 pb-4">
                <div>
                  <h2 className="font-serif text-2xl font-bold text-teal-100">{activeReport.title}</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    {activeReport.regionLabel} · Generated {new Date(activeReport.generatedAt || activeReport.createdAt).toLocaleString()}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={downloadingPdf}
                  onClick={handleDownloadPdf}
                  className="rounded-full bg-teal-300 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-200 disabled:opacity-50"
                >
                  {downloadingPdf ? 'Preparing PDF…' : 'Download PDF'}
                </button>
              </div>

              {sections.unavailableSections?.length > 0 && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <strong>Some data sources were unreachable:</strong>{' '}
                  {sections.unavailableSections.map((u) => `${u.section} (${u.reason})`).join('; ')}
                </div>
              )}

              <p className="rounded-xl border border-teal-900/40 bg-[#061a22] p-4 text-sm leading-relaxed text-slate-200">
                {activeReport.narrative}
              </p>

              {/* Microplastics */}
              {sections.microplastics && (
                <div className="space-y-3 rounded-xl border border-teal-900/40 bg-[#061a22] p-4">
                  <h3 className="font-serif text-base font-bold text-teal-200">1. Marine Microplastics (NOAA NCEI)</h3>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg bg-[#08242c] p-3">
                      <span className="text-[11px] text-slate-400">Observations</span>
                      <b className="block text-lg text-teal-100">{sections.microplastics.count}</b>
                    </div>
                    <div className="rounded-lg bg-[#08242c] p-3">
                      <span className="text-[11px] text-slate-400">Avg class score</span>
                      <b className="block text-lg text-amber-300">{sections.microplastics.avgScore}/100</b>
                    </div>
                    <div className="rounded-lg bg-[#08242c] p-3">
                      <span className="text-[11px] text-slate-400">Max class score</span>
                      <b className="block text-lg text-rose-300">{sections.microplastics.maxScore}/100</b>
                    </div>
                    <div className="rounded-lg bg-[#08242c] p-3">
                      <span className="text-[11px] text-slate-400">≤50 km from reefs</span>
                      <b className="block text-lg text-teal-100">
                        {sections.microplastics.nearReefsCount ?? '-'}
                      </b>
                    </div>
                  </div>
                </div>
              )}

              {/* Reef Status + Cover Bars */}
              {sections.reefStatus && (
                <div className="space-y-3 rounded-xl border border-teal-900/40 bg-[#061a22] p-4">
                  <h3 className="font-serif text-base font-bold text-teal-200">
                    2. Reef Benthic Cover ({sections.reefStatus.surveyCount} verified surveys)
                  </h3>
                  <BarRow label="Hard coral cover" value={sections.reefStatus.avgCoralPct} color="bg-teal-400" />
                  <BarRow label="Algae cover" value={sections.reefStatus.avgAlgaePct} color="bg-amber-400" />
                  <BarRow label="Sand / rubble cover" value={sections.reefStatus.avgSandRubblePct} color="bg-slate-400" />
                  {sections.reefStatus.yearlyTrend?.length > 1 && (
                    <div className="pt-2">
                      <p className="mb-2 text-xs font-semibold text-slate-300">Yearly coral cover trend</p>
                      <div className="grid gap-2 sm:grid-cols-3">
                        {sections.reefStatus.yearlyTrend.map((t) => (
                          <div key={t.year} className="rounded-lg bg-[#08242c] px-3 py-2 text-xs">
                            <strong>{t.year}</strong>: {t.avgCoralPct ?? '-'}% ({t.surveys} surveys)
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Community Photos */}
              {sections.communityObservations && (
                <div className="space-y-3 rounded-xl border border-teal-900/40 bg-[#061a22] p-4">
                  <h3 className="font-serif text-base font-bold text-teal-200">
                    3. Community Coral Observations ({sections.communityObservations.total})
                  </h3>
                  <div className="grid grid-cols-4 gap-2 text-center text-xs">
                    {Object.entries(sections.communityObservations.byHealth || {}).map(([k, v]) => (
                      <div key={k} className="rounded-lg bg-[#08242c] p-2">
                        <span className="capitalize text-slate-400">{k}</span>
                        <b className="block text-base text-teal-100">{v}</b>
                      </div>
                    ))}
                  </div>
                  {sections.communityObservations.samples?.length > 0 && (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {sections.communityObservations.samples.map((s) => (
                        <figure key={s.id} className="overflow-hidden rounded-lg border border-teal-900/40 bg-[#08242c]">
                          <img src={s.imageUrl} alt={s.speciesName} loading="lazy" className="h-24 w-full object-cover" />
                          <figcaption className="p-2 text-[11px] text-slate-300">
                            <span className="block truncate font-semibold">{s.speciesName}</span>
                            <span className="text-slate-400">{s.uploaderName}</span>
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Species + Thermal Stress */}
              <div className="grid gap-4 md:grid-cols-2">
                {sections.species && (
                  <div className="space-y-2 rounded-xl border border-teal-900/40 bg-[#061a22] p-4">
                    <h3 className="font-serif text-base font-bold text-teal-200">4. Top Coral Species (OBIS)</h3>
                    {sections.species.topSpecies?.length > 0 ? (
                      <div className="space-y-2">
                        {sections.species.topSpecies.slice(0, 6).map((sp) => (
                          <BarRow
                            key={sp.scientificName}
                            label={sp.scientificName}
                            value={sp.occurrences}
                            max={sections.species.topSpecies[0].occurrences}
                            suffix=" rec"
                            color="bg-cyan-400"
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">No OBIS Scleractinia occurrences in this box.</p>
                    )}
                  </div>
                )}

                {sections.thermalStress && (
                  <div className="space-y-2 rounded-xl border border-teal-900/40 bg-[#061a22] p-4">
                    <h3 className="font-serif text-base font-bold text-teal-200">
                      5. Thermal Stress (NOAA Coral Reef Watch)
                    </h3>
                    <p className="text-xs text-slate-400">
                      Midpoint ({sections.thermalStress.sampledAt.lat}, {sections.thermalStress.sampledAt.lng})
                    </p>
                    <ul className="space-y-1 text-sm">
                      <li>Sea Surface Temp: <strong>{sections.thermalStress.seaSurfaceTempC ?? '-'} °C</strong></li>
                      <li>Degree Heating Weeks: <strong>{sections.thermalStress.degreeHeatingWeeks ?? '-'}</strong></li>
                      <li>Bleaching Alert Area: <strong>{sections.thermalStress.bleachingAlertLevel ?? '-'}</strong></li>
                    </ul>
                  </div>
                )}
              </div>

              {/* Methods & Limitations */}
              <div className="space-y-2 rounded-xl border border-teal-900/40 bg-[#061a22] p-4 text-xs text-slate-300">
                <h3 className="font-semibold text-teal-200">Methods, Data Sources &amp; Limitations</h3>
                <ul className="list-disc space-y-1 pl-4">
                  {(sections.methodsAndSources || []).map((m) => (
                    <li key={m.name}>
                      <a href={m.url} target="_blank" rel="noreferrer" className="text-teal-300 underline">
                        {m.name} ↗
                      </a>{' '}
                      ({m.accession}, accessed {m.accessDate})
                    </li>
                  ))}
                </ul>
                <ul className="list-disc space-y-1 pl-4 pt-2 text-slate-400">
                  {(sections.limitations || []).map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                </ul>
              </div>
            </article>
          )}
        </section>
      </div>
    </main>
  );
}
