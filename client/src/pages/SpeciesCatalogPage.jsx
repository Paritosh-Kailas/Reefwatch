import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getSpeciesCatalog, searchSpeciesCatalog } from '../api/speciesApi';

export default function SpeciesCatalogPage() {
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('');
  const [genus, setGenus] = useState('');
  const [page, setPage] = useState(1);

  const [families, setFamilies] = useState([]);
  const [totalCatalogCount, setTotalCatalogCount] = useState(0);
  const [results, setResults] = useState([]);
  const [totalResults, setTotalResults] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeIndex, setActiveIndex] = useState(-1);

  const hasActiveCriteria = query.trim().length >= 2 || Boolean(family) || genus.trim().length >= 2;

  // Load initial catalog metadata (total count + Scleractinia families list only)
  useEffect(() => {
    getSpeciesCatalog()
      .then(({ data }) => {
        setFamilies(data?.families || []);
        setTotalCatalogCount(Number(data?.totalCatalogCount) || 0);
      })
      .catch(() => {
        // Non-fatal metadata load
      });
  }, []);

  const runSearch = useCallback(async () => {
    if (!hasActiveCriteria) {
      setResults([]);
      setTotalResults(0);
      setTotalPages(1);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const params = {
        page,
        limit: 20,
        ...(family ? { family } : {}),
        ...(genus.trim() ? { genus: genus.trim() } : {}),
      };

      const { data } =
        query.trim().length >= 2
          ? await searchSpeciesCatalog({ ...params, q: query.trim() })
          : await getSpeciesCatalog(params);

      setResults(data?.results || []);
      setTotalResults(Number(data?.total) || 0);
      setTotalPages(Number(data?.totalPages) || 1);
      setActiveIndex(-1);
    } catch {
      setError('Species search failed. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [hasActiveCriteria, query, family, genus, page]);

  useEffect(() => {
    const timer = setTimeout(runSearch, 300);
    return () => clearTimeout(timer);
  }, [runSearch]);

  const detailUrl = (sp) =>
    `/species/${sp.aphiaId || 0}?name=${encodeURIComponent(sp.scientificName)}`;

  const handleKeyDown = (e) => {
    if (!results.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && activeIndex >= 0 && results[activeIndex]) {
      e.preventDefault();
      navigate(detailUrl(results[activeIndex]));
    } else if (e.key === 'Escape') {
      setActiveIndex(-1);
    }
  };

  return (
    <main className="mx-auto max-w-4xl px-4 py-10 text-slate-100">
      <h1 className="font-serif text-3xl font-bold text-teal-100">Coral species catalog</h1>

      {/* Search bar + filters only */}
      <section className="mt-5 space-y-3 rounded-2xl border border-teal-900/50 bg-[#071f26] p-5">
        <div>
          <label htmlFor="species-search" className="mb-1.5 flex justify-between text-xs text-slate-400">
            <span>Search scientific or common name</span>
            {totalCatalogCount > 0 && (
              <span>{totalCatalogCount.toLocaleString()} accepted Scleractinia species</span>
            )}
          </label>
          <input
            id="species-search"
            type="search"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-autocomplete="list"
            value={query}
            onKeyDown={handleKeyDown}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Type a species or common name (e.g. Acropora, staghorn, brain coral)..."
            className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-4 py-3 text-sm text-slate-100 outline-none focus:border-teal-400"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="family-filter" className="mb-1 block text-xs text-slate-400">
              Family
            </label>
            <select
              id="family-filter"
              value={family}
              onChange={(e) => {
                setFamily(e.target.value);
                setPage(1);
              }}
              className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2 text-sm text-slate-100 outline-none focus:border-teal-400"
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
              onChange={(e) => {
                setGenus(e.target.value);
                setPage(1);
              }}
              placeholder="e.g. Porites"
              className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2 text-sm text-slate-100 outline-none focus:border-teal-400"
            />
          </div>
        </div>
      </section>

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">
          {error}
        </p>
      )}

      {hasActiveCriteria && (
        <section className="mt-5">
          {loading ? (
            <p className="py-6 text-sm text-slate-400">Searching coral species…</p>
          ) : results.length === 0 ? (
            <p className="py-6 text-sm text-slate-400">No matching coral species found.</p>
          ) : (
            <>
              <p className="mb-2 text-xs text-slate-400">
                {totalResults.toLocaleString()} matching species
              </p>
              <ul role="listbox" className="divide-y divide-teal-900/40 rounded-2xl border border-teal-900/50 bg-[#071f26]">
                {results.map((sp, idx) => (
                  <li key={`${sp.aphiaId || sp.gbifKey || sp.scientificName}`}>
                    <Link
                      to={detailUrl(sp)}
                      className={`flex flex-wrap items-baseline justify-between gap-2 px-4 py-3 text-sm transition hover:bg-teal-900/30 ${
                        idx === activeIndex ? 'bg-teal-900/40' : ''
                      }`}
                    >
                      <div>
                        <span className="font-serif font-semibold italic text-teal-100">
                          {sp.scientificName}
                        </span>
                        {sp.commonName && (
                          <span className="ml-2 text-xs text-teal-300">
                            — {sp.commonName}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-slate-400">{sp.family || ''}</span>
                    </Link>
                  </li>
                ))}
              </ul>

              {totalPages > 1 && (
                <div className="mt-5 flex items-center justify-center gap-3">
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
        </section>
      )}
    </main>
  );
}
