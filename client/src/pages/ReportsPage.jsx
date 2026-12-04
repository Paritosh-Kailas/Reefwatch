import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getDensityMap, getDensityStats, uploadDensityCsv } from '../api/densityApi';
import { useAuth } from '../hooks/useAuth';

const fmt = (n) => new Intl.NumberFormat().format(Number(n) || 0);
const pct = (n) => (n == null ? '-' : `${Number(n).toFixed(1)}%`);

const columns = [
  ['Reef site', 'name'],
  ['Country / region', 'location'],
  ['Survey date', 'surveyDate'],
  ['Latitude', 'lat'],
  ['Longitude', 'lng'],
  ['Coral coverage (%)', 'coralCoverage'],
  ['Algae coverage (%)', 'algaeCoverage'],
  ['Sand / rubble (%)', 'sandOrRubble'],
  ['Other biotic (%)', 'otherCoverage'],
  ['Density class', 'densityClass'],
  ['Source', 'source'],
  ['Citation', 'citation'],
];

function exportCsv(rows) {
  const cell = (value) => {
    const s = value == null ? '' : String(value);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [
    columns.map(([label]) => cell(label)).join(','),
    ...rows.map((r) => columns.map(([, key]) => cell(r[key])).join(',')),
  ].join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'reefwatch-density-report.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export default function ReportsPage() {
  const { user } = useAuth();
  const [reefs, setReefs] = useState([]);
  const [stats, setStats] = useState(null);
  const [thresholds, setThresholds] = useState({ denseMinPct: 30, moderateMinPct: 10 });
  const [sources, setSources] = useState([]);
  const [lastIngestedAt, setLastIngestedAt] = useState(null);

  const [status, setStatus] = useState('loading');
  const [query, setQuery] = useState('');
  const [densityFilter, setDensityFilter] = useState('All');
  const [sortBy, setSortBy] = useState('surveyDate');
  const [sortDir, setSortDir] = useState('desc');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalRows, setTotalRows] = useState(0);

  // Admin CSV upload state
  const [csvFile, setCsvFile] = useState(null);
  const [csvVerified, setCsvVerified] = useState(true);
  const [uploadStatus, setUploadStatus] = useState('');

  const load = useCallback(async () => {
    setStatus('loading');
    try {
      const [mapRes, statsRes] = await Promise.all([
        getDensityMap({
          page,
          limit: 25,
          sortBy,
          sortDir,
          ...(query.trim() ? { search: query.trim() } : {}),
          ...(densityFilter !== 'All' ? { densityClass: densityFilter } : {}),
        }),
        getDensityStats(),
      ]);

      if (!Array.isArray(mapRes.data?.data)) throw new Error('Unexpected density response');
      setReefs(mapRes.data.data);
      setTotalRows(Number(mapRes.data.total) || 0);
      setTotalPages(Number(mapRes.data.totalPages) || 1);
      if (mapRes.data.thresholds) setThresholds(mapRes.data.thresholds);
      setSources(mapRes.data.sources || []);
      setLastIngestedAt(mapRes.data.lastIngestedAt || null);
      setStats(statsRes.data?.data || null);
      setStatus('ready');
    } catch (error) {
      console.error('[DensityReport] Load failed:', error);
      setStatus('error');
    }
  }, [page, sortBy, sortDir, query, densityFilter]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const toggleSort = (field) => {
    if (sortBy === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(field);
      setSortDir('desc');
    }
    setPage(1);
  };

  const handleAdminUpload = async (e) => {
    e.preventDefault();
    if (!csvFile) return;
    setUploadStatus('Uploading…');
    try {
      const fd = new FormData();
      fd.append('file', csvFile);
      fd.append('verified', String(csvVerified));
      const { data } = await uploadDensityCsv(fd);
      setUploadStatus(`Imported ${data.imported} rows (rejected: ${data.rejected}).`);
      setCsvFile(null);
      load();
    } catch (err) {
      setUploadStatus(err.response?.data?.message || 'CSV upload failed.');
    }
  };

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 text-slate-100">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[.2em] text-teal-300">
            Reefwatch · Benthic Cover
          </p>
          <h1 className="font-serif text-3xl font-bold">Global reef density report</h1>
          <p className="mt-1 text-sm text-slate-400">
            Verified benthic coral-cover surveys with density classification, map links, and CSV export.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={load}
            className="rounded-lg border border-teal-800 px-4 py-2 text-sm text-teal-200 hover:border-teal-500"
          >
            Refresh
          </button>
          <button
            type="button"
            disabled={!reefs.length}
            onClick={() => exportCsv(reefs)}
            className="rounded-lg bg-teal-300 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-40"
          >
            Download CSV
          </button>
        </div>
      </header>

      {/* Classification explanation + Sources */}
      <section className="mb-6 grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-teal-900/50 bg-[#071f26] p-4 text-xs text-slate-300">
          <h2 className="font-semibold text-teal-200">How density is classified</h2>
          <p className="mt-1 leading-relaxed">
            Derived strictly from measured hard-coral percent cover:{' '}
            <strong className="text-emerald-300">Dense</strong> (&ge; {thresholds.denseMinPct}%),{' '}
            <strong className="text-amber-300">Moderate</strong> ({thresholds.moderateMinPct}%–
            {(thresholds.denseMinPct - 0.1).toFixed(1)}%), and{' '}
            <strong className="text-rose-300">Sparse</strong> (&lt; {thresholds.moderateMinPct}%).
            Fields not measured by a source dataset are shown as <code>-</code>.
          </p>
        </div>

        <div className="rounded-xl border border-teal-900/50 bg-[#071f26] p-4 text-xs text-slate-300">
          <h2 className="font-semibold text-teal-200">Data sources &amp; provenance</h2>
          {sources.length > 0 ? (
            <ul className="mt-1 space-y-1">
              {sources.map((s) => (
                <li key={s.name}>
                  <a href={s.url} target="_blank" rel="noreferrer" className="text-teal-300 underline">
                    {s.name} ↗
                  </a>{' '}
                  <span className="text-slate-400">({s.citation})</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-slate-400">No verified survey datasets ingested yet.</p>
          )}
          {lastIngestedAt && (
            <p className="mt-1.5 text-[11px] text-slate-500">
              Last ingested: {new Date(lastIngestedAt).toLocaleString()}
            </p>
          )}
        </div>
      </section>

      {status === 'loading' && reefs.length === 0 && (
        <p className="py-12 text-center text-slate-400">Loading density report…</p>
      )}

      {status === 'error' && (
        <section className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-5">
          <p className="font-semibold text-rose-200">Density data could not be loaded.</p>
          <p className="mt-1 text-sm text-slate-400">
            Check that the backend is running and /api/density/map is reachable.
          </p>
          <button onClick={load} className="mt-4 rounded-lg border border-rose-400/40 px-3 py-2 text-sm">
            Try again
          </button>
        </section>
      )}

      {status !== 'error' && (
        <>
          <section className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ['Verified surveys', fmt(stats?.totalReefs ?? 0)],
              ['Average coral coverage', pct(stats?.avgCoralCoverage ?? 0)],
              [`Dense reefs (≥${thresholds.denseMinPct}%)`, fmt(stats?.denseReefs ?? 0)],
              [`Sparse reefs (<${thresholds.moderateMinPct}%)`, fmt(stats?.sparseReefs ?? 0)],
            ].map(([label, value]) => (
              <article key={label} className="rounded-xl border border-teal-900/50 bg-[#0a2b33] p-4">
                <p className="text-xs uppercase tracking-wide text-slate-400">{label}</p>
                <p className="mt-2 text-2xl font-bold text-teal-100">{value}</p>
              </article>
            ))}
          </section>

          <section className="overflow-hidden rounded-xl border border-teal-900/50 bg-[#08252d]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-teal-900/50 p-4">
              <div>
                <h2 className="font-semibold text-teal-100">Reef coverage records</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Showing {reefs.length} of {totalRows.toLocaleString()} verified records
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search site or region"
                  aria-label="Search site or region"
                  className="w-56 rounded-lg border border-teal-900 bg-[#061c23] px-3 py-2 text-sm outline-none focus:border-teal-400"
                />
                <select
                  value={densityFilter}
                  onChange={(e) => {
                    setDensityFilter(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Filter by density class"
                  className="rounded-lg border border-teal-900 bg-[#061c23] px-3 py-2 text-sm"
                >
                  <option>All</option>
                  <option>Dense</option>
                  <option>Moderate</option>
                  <option>Sparse</option>
                </select>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-left text-sm">
                <thead className="bg-[#0d333c] text-xs uppercase tracking-wide text-slate-400">
                  <tr>
                    {[
                      ['siteName', 'Reef site'],
                      ['countryRegion', 'Region'],
                      ['surveyDate', 'Date'],
                      ['coralCoverPct', 'Coral'],
                      ['algaePct', 'Algae'],
                      [null, 'Sand / rubble'],
                      ['densityClass', 'Density'],
                      [null, 'Map'],
                    ].map(([field, label]) => (
                      <th key={label} className="px-4 py-3 font-medium">
                        {field ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(field)}
                            className="flex items-center gap-1 hover:text-teal-200"
                          >
                            {label}
                            {sortBy === field && <span>{sortDir === 'asc' ? '↑' : '↓'}</span>}
                          </button>
                        ) : (
                          label
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-teal-900/40">
                  {reefs.map((r) => (
                    <tr key={r.id} className="hover:bg-teal-900/20">
                      <td className="px-4 py-3 font-medium">
                        {r.name}
                        <span className="block text-[11px] text-slate-500">{r.source}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-300">{r.location}</td>
                      <td className="px-4 py-3 text-xs text-slate-400">{r.surveyDate || '-'}</td>
                      <td className="px-4 py-3 font-semibold text-teal-200">{pct(r.coralCoverage)}</td>
                      <td className="px-4 py-3">{pct(r.algaeCoverage)}</td>
                      <td className="px-4 py-3">{pct(r.sandOrRubble)}</td>
                      <td className="px-4 py-3">
                        <span className="rounded-full bg-teal-950 px-2.5 py-0.5 text-xs">
                          {r.densityClass} ({pct(r.coralCoverage)})
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {r.lat != null && r.lng != null ? (
                          <Link
                            to={`/dashboard?lat=${r.lat}&lng=${r.lng}&zoom=7`}
                            className="text-xs text-teal-300 hover:underline"
                          >
                            View on map →
                          </Link>
                        ) : (
                          '-'
                        )}
                      </td>
                    </tr>
                  ))}
                  {!reefs.length && status === 'ready' && (
                    <tr>
                      <td colSpan="8" className="px-4 py-10 text-center text-slate-400">
                        {totalRows === 0
                          ? 'No verified reef density surveys have been ingested into MongoDB yet.'
                          : 'No records match these filters.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-teal-900/40 px-4 py-3 text-xs">
                <span className="text-slate-400">
                  Page {page} of {totalPages}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    className="rounded border border-teal-800 px-3 py-1 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    className="rounded border border-teal-800 px-3 py-1 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Admin-only CSV upload */}
          {user?.role === 'admin' && (
            <section className="mt-8 rounded-xl border border-teal-900/50 bg-[#071f26] p-5">
              <h2 className="font-serif text-lg font-bold text-teal-100">Admin: Upload survey CSV</h2>
              <p className="mt-1 text-xs text-slate-400">
                Required columns: siteName, countryRegion, lat, lng, surveyDate, coralCoverPct, source, sourceUrl, citation.
              </p>
              <form onSubmit={handleAdminUpload} className="mt-4 flex flex-wrap items-center gap-3">
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
                  className="text-xs text-slate-300"
                />
                <label className="flex items-center gap-1.5 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={csvVerified}
                    onChange={(e) => setCsvVerified(e.target.checked)}
                    className="accent-teal-400"
                  />
                  Mark as verified
                </label>
                <button
                  type="submit"
                  disabled={!csvFile}
                  className="rounded-lg bg-teal-500 px-4 py-1.5 text-xs font-semibold text-[#042128] disabled:opacity-40"
                >
                  Upload CSV
                </button>
                {uploadStatus && <span className="text-xs text-teal-200">{uploadStatus}</span>}
              </form>
            </section>
          )}
        </>
      )}
    </main>
  );
}
