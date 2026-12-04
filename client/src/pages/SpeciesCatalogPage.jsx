import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getSpeciesCatalog, searchSpeciesCatalog } from '../api/speciesApi';

function CoralPlaceholder() {
  return (
    <div className="flex h-44 w-full flex-col items-center justify-center bg-gradient-to-br from-[#082e38] to-[#051820] text-teal-300/60">
      <span className="text-4xl" aria-hidden="true">🪸</span>
      <span className="mt-1 text-[11px]">No photo available</span>
    </div>
  );
}

export default function SpeciesCatalogPage() {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('');
  const [genus, setGenus] = useState('');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState([]);
  const [families, setFamilies] = useState([]);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadBrowse = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await getSpeciesCatalog({
        page,
        limit: 12,
        ...(family ? { family } : {}),
        ...(genus.trim() ? { genus: genus.trim() } : {}),
      });
      setItems(data?.results || []);
      setFamilies(data?.families || []);
      setTotalPages(data?.totalPages || 1);
      setTotal(data?.total || 0);
    } catch {
      setError('Could not load coral species catalog. Check that the backend is running.');
    } finally {
      setLoading(false);
    }
  }, [page, family, genus]);

  // Debounced search-as-you-type when query >= 2 chars, otherwise browse catalog
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length >= 2) {
      const timer = setTimeout(async () => {
        setLoading(true);
        setError('');
        try {
          const { data } = await searchSpeciesCatalog({ q: trimmed, limit: 18 });
          setItems(data?.results || []);
          setTotalPages(1);
          setTotal(data?.results?.length || 0);
        } catch {
          setError('Species search failed. Please try again.');
        } finally {
          setLoading(false);
        }
      }, 350);
      return () => clearTimeout(timer);
    }
    loadBrowse();
  }, [query, loadBrowse]);

  return (
    <main className="mx-auto max-w-7xl px-4 py-8 text-slate-100">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.2em] text-teal-300">
            WoRMS · OBIS · GBIF
          </p>
          <h1 className="mt-1 font-serif text-3xl font-bold">Coral species catalog</h1>
          <p className="mt-1 text-sm text-slate-400">
            Browse stony corals (Order Scleractinia), search scientific or common names, and inspect global occurrence distributions.
          </p>
        </div>
        <Link
          to="/report-coral"
          className="rounded-full bg-teal-500 px-5 py-2 text-xs font-semibold text-[#042128] transition hover:bg-teal-400"
        >
          + Report a coral
        </Link>
      </header>

      {/* Search & Filters */}
      <section className="mb-6 grid gap-3 rounded-2xl border border-teal-900/50 bg-[#071f26] p-4 sm:grid-cols-3">
        <div>
          <label htmlFor="species-search" className="mb-1 block text-xs text-slate-400">
            Search scientific or common name
          </label>
          <input
            id="species-search"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="e.g., Acropora, staghorn, brain coral…"
            className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3.5 py-2 text-sm text-slate-100 outline-none focus:border-teal-400"
          />
        </div>

        <div>
          <label htmlFor="family-filter" className="mb-1 block text-xs text-slate-400">
            Family
          </label>
          <select
            id="family-filter"
            value={family}
            disabled={query.trim().length >= 2}
            onChange={(e) => {
              setFamily(e.target.value);
              setPage(1);
            }}
            className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2 text-sm text-slate-100 outline-none focus:border-teal-400 disabled:opacity-50"
          >
            <option value="">All families</option>
            {families.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="genus-filter" className="mb-1 block text-xs text-slate-400">
            Genus
          </label>
          <input
            id="genus-filter"
            type="text"
            value={genus}
            disabled={query.trim().length >= 2}
            onChange={(e) => {
              setGenus(e.target.value);
              setPage(1);
            }}
            placeholder="e.g., Porites"
            className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3.5 py-2 text-sm text-slate-100 outline-none focus:border-teal-400 disabled:opacity-50"
          />
        </div>
      </section>

      {error && (
        <div role="alert" className="mb-6 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-64 animate-pulse rounded-2xl border border-teal-900/40 bg-[#071f26]" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-teal-900/40 bg-[#071f26] p-12 text-center">
          <p className="text-slate-300">No matching coral species found.</p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setFamily('');
              setGenus('');
              setPage(1);
            }}
            className="mt-4 rounded-full border border-teal-600/50 px-4 py-1.5 text-xs text-teal-300 hover:bg-teal-800/30"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <>
          <p className="mb-3 text-xs text-slate-400">
            Showing {items.length} of {total} species
          </p>

          <section className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {items.map((sp) => {
              const detailId = sp.aphiaId || 0;
              const detailUrl = `/species/${detailId}?name=${encodeURIComponent(sp.scientificName)}`;
              return (
                <Link
                  key={`${sp.aphiaId || sp.gbifKey || sp.scientificName}`}
                  to={detailUrl}
                  className="group overflow-hidden rounded-2xl border border-teal-900/50 bg-[#071f26] transition hover:-translate-y-1 hover:border-teal-500/70"
                >
                  {sp.imageUrl ? (
                    <img
                      src={sp.imageUrl}
                      alt={sp.scientificName}
                      loading="lazy"
                      className="h-44 w-full object-cover transition group-hover:scale-105"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  ) : (
                    <CoralPlaceholder />
                  )}

                  <div className="p-4">
                    <h2 className="font-serif text-base font-bold italic text-teal-100">
                      {sp.scientificName}
                    </h2>
                    {sp.commonName && (
                      <p className="mt-0.5 text-xs capitalize text-teal-300">{sp.commonName}</p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                      {sp.family && (
                        <span className="rounded-md bg-teal-950/80 px-2 py-0.5">{sp.family}</span>
                      )}
                      {sp.conservationStatus && (
                        <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-200">
                          {sp.conservationStatus}
                        </span>
                      )}
                    </div>
                  </div>
                </Link>
              );
            })}
          </section>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="mt-8 flex items-center justify-center gap-3">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-full border border-teal-800 px-4 py-1.5 text-xs text-teal-200 disabled:opacity-40"
              >
                ← Previous
              </button>
              <span className="text-xs text-slate-400">
                Page {page} of {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-full border border-teal-800 px-4 py-1.5 text-xs text-teal-200 disabled:opacity-40"
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}

      <footer className="mt-10 border-t border-teal-900/40 pt-4 text-center text-xs text-slate-500">
        Taxonomy &amp; records courtesy of WoRMS, OBIS, and GBIF.
      </footer>
    </main>
  );
}
