import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import exifr from 'exifr';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import axiosInstance from '../api/axiosInstance';

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXT = /\.(jpe?g|png|webp|heic|heif)$/i;

const pinIcon = L.divIcon({
  className: 'custom-coral-pin',
  html: '<div style="width:20px;height:20px;border-radius:9999px;background:#2dd4bf;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.5)"></div>',
  iconSize: [20, 20],
  iconAnchor: [10, 10],
});

function MiniMapEvents({ position, onChange }) {
  const map = useMap();
  useEffect(() => {
    if (position) {
      map.setView([position.lat, position.lng], Math.max(map.getZoom(), 6));
    }
  }, [position, map]);

  useMapEvents({
    click(e) {
      onChange({ lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)), source: 'map-click' });
    },
  });

  if (!position) return null;
  return (
    <Marker
      position={[position.lat, position.lng]}
      icon={pinIcon}
      draggable
      eventHandlers={{
        dragend(e) {
          const ll = e.target.getLatLng();
          onChange({ lat: Number(ll.lat.toFixed(6)), lng: Number(ll.lng.lng.toFixed(6)), source: 'drag-adjusted' });
        },
      }}
    />
  );
}

/** Re-encode JPEG/PNG/WebP via canvas to strip EXIF metadata client-side before upload */
async function stripExifClientSide(file) {
  if (/\.heic|\.heif/i.test(file.name) || /heic|heif/i.test(file.type)) {
    return file; // Server also strips EXIF; browser canvas may not decode HEIC natively
  }
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const maxDim = 2000;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      const outType = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      canvas.toBlob(
        (blob) => {
          if (!blob) return resolve(file);
          resolve(new File([blob], file.name.replace(/\.\w+$/, outType === 'image/png' ? '.png' : '.jpg'), { type: outType }));
        },
        outType,
        0.9
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

export default function ReportCoralPage() {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [coords, setCoords] = useState({ lat: -18.2871, lng: 147.6992, source: 'default' });
  const [geoNotice, setGeoNotice] = useState('Click on the mini-map, drag the pin, or upload a geotagged photo.');
  const [speciesName, setSpeciesName] = useState('');
  const [speciesAphiaId, setSpeciesAphiaId] = useState(null);
  const [speciesSuggestions, setSpeciesSuggestions] = useState([]);
  const [observationDate, setObservationDate] = useState(new Date().toISOString().slice(0, 10));
  const [depthM, setDepthM] = useState('');
  const [health, setHealth] = useState('healthy');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const searchTimer = useRef(null);

  useEffect(() => () => previewUrl && URL.revokeObjectURL(previewUrl), [previewUrl]);

  const handleFileChange = async (e) => {
    const selected = e.target.files?.[0];
    setError('');
    setSuccessMsg('');
    if (!selected) return;

    if (!ALLOWED_EXT.test(selected.name) && !/^image\/(jpeg|png|webp|heic|heif)$/i.test(selected.type)) {
      setError('Unsupported file type. Please choose JPG, PNG, WebP, or HEIC.');
      return;
    }
    if (selected.size > MAX_BYTES) {
      setError('Image is too large (max 10 MB).');
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(selected);
    setPreviewUrl(URL.createObjectURL(selected));

    // Priority 1: EXIF GPS & Date
    try {
      const exif = await exifr.parse(selected, { gps: true });
      if (exif?.DateTimeOriginal instanceof Date && !Number.isNaN(exif.DateTimeOriginal.getTime())) {
        setObservationDate(exif.DateTimeOriginal.toISOString().slice(0, 10));
      }
      if (Number.isFinite(exif?.latitude) && Number.isFinite(exif?.longitude)) {
        setCoords({
          lat: Number(exif.latitude.toFixed(6)),
          lng: Number(exif.longitude.toFixed(6)),
          source: 'exif',
        });
        setGeoNotice('Location extracted from photo EXIF GPS (stripped before upload). Drag pin to adjust.');
        return;
      }
    } catch {
      // EXIF unavailable, fall through to geolocation
    }

    // Priority 2: Browser geolocation
    if (navigator.geolocation) {
      setGeoNotice('No EXIF GPS found — requesting browser location…');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setCoords({
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
            source: 'browser-geolocation',
          });
          setGeoNotice('Using browser geolocation. Drag the pin or click the map to adjust.');
        },
        () => {
          setGeoNotice('No EXIF GPS or browser location — click the mini-map or enter coordinates manually.');
        },
        { timeout: 6000 }
      );
    } else {
      setGeoNotice('No EXIF GPS found — click the mini-map or enter coordinates manually.');
    }
  };

  const handleSpeciesInput = (val) => {
    setSpeciesName(val);
    setSpeciesAphiaId(null);
    clearTimeout(searchTimer.current);
    if (val.trim().length < 2) {
      setSpeciesSuggestions([]);
      return;
    }
    searchTimer.current = setTimeout(async () => {
      try {
        const { data } = await axiosInstance.get('/species/catalog/search', { params: { q: val.trim(), limit: 6 } });
        setSpeciesSuggestions(data?.results || []);
      } catch {
        setSpeciesSuggestions([]);
      }
    }, 300);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    if (!file) {
      setError('Please select a coral photo to upload.');
      return;
    }

    setSubmitting(true);
    try {
      const cleanFile = await stripExifClientSide(file);
      const formData = new FormData();
      formData.append('image', cleanFile);
      formData.append('lat', String(coords.lat));
      formData.append('lng', String(coords.lng));
      if (speciesName.trim()) formData.append('speciesName', speciesName.trim());
      if (speciesAphiaId) formData.append('speciesAphiaId', String(speciesAphiaId));
      if (observationDate) formData.append('observationDate', observationDate);
      if (depthM !== '') formData.append('depthM', String(depthM));
      formData.append('health', health);
      if (notes.trim()) formData.append('notes', notes.trim());

      const { data } = await axiosInstance.post('/community-corals', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setSuccessMsg(data?.message || 'Coral observation uploaded!');
      setFile(null);
      setPreviewUrl('');
      setNotes('');
      setDepthM('');
    } catch (err) {
      setError(err.response?.data?.message || 'Upload failed. Check that the backend & Supabase are configured.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 text-slate-100">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[.2em] text-teal-300">Community Science</p>
          <h1 className="mt-1 font-serif text-3xl font-bold">Report a coral observation</h1>
          <p className="mt-1 text-sm text-slate-400">
            Upload a geotagged reef photo. EXIF metadata is read locally for coordinates and stripped before public storage.
          </p>
        </div>
        <Link to="/dashboard" className="rounded-full border border-teal-700/50 px-4 py-2 text-xs text-teal-200 hover:border-teal-400">
          ← Back to Global Map
        </Link>
      </header>

      <form onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-2">
        {/* Left: Photo & Metadata */}
        <section className="space-y-4 rounded-2xl border border-teal-900/50 bg-[#071f26] p-6">
          <div>
            <label htmlFor="coral-photo" className="mb-2 block text-sm font-medium text-teal-100">
              Coral photograph (JPG, PNG, WebP, HEIC · max 10 MB)
            </label>
            <input
              id="coral-photo"
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.heic,.heif,image/*"
              onChange={handleFileChange}
              className="block w-full rounded-xl border border-teal-900/60 bg-[#061a22] p-2.5 text-sm text-slate-300 file:mr-4 file:rounded-lg file:border-0 file:bg-teal-600 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-teal-500"
            />
            {previewUrl && (
              <img
                src={previewUrl}
                alt="Selected coral observation preview"
                className="mt-3 max-h-56 w-full rounded-xl border border-teal-900/40 object-cover"
              />
            )}
          </div>

          {/* Species Autocomplete */}
          <div className="relative">
            <label htmlFor="species-input" className="mb-1.5 block text-sm font-medium text-teal-100">
              Species <span className="text-xs text-slate-400">(optional, autocomplete from catalog)</span>
            </label>
            <input
              id="species-input"
              type="text"
              value={speciesName}
              onChange={(e) => handleSpeciesInput(e.target.value)}
              placeholder="e.g., Acropora cervicornis"
              className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-4 py-2.5 text-sm text-slate-100 outline-none focus:border-teal-400"
            />
            {speciesSuggestions.length > 0 && (
              <ul className="absolute z-20 mt-1 max-h-44 w-full overflow-y-auto rounded-xl border border-teal-800 bg-[#06222a] shadow-xl">
                {speciesSuggestions.map((s) => (
                  <li key={s.aphiaId || s.scientificName}>
                    <button
                      type="button"
                      onClick={() => {
                        setSpeciesName(s.scientificName);
                        setSpeciesAphiaId(s.aphiaId || null);
                        setSpeciesSuggestions([]);
                      }}
                      className="flex w-full justify-between px-4 py-2 text-left text-xs hover:bg-teal-800/40"
                    >
                      <span className="font-medium text-teal-100">{s.scientificName}</span>
                      <span className="text-slate-400">{s.family || s.rank || ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="obs-date" className="mb-1.5 block text-sm font-medium text-teal-100">
                Observation date
              </label>
              <input
                id="obs-date"
                type="date"
                value={observationDate}
                onChange={(e) => setObservationDate(e.target.value)}
                className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2 text-sm text-slate-100 outline-none focus:border-teal-400"
              />
            </div>
            <div>
              <label htmlFor="obs-depth" className="mb-1.5 block text-sm font-medium text-teal-100">
                Depth (m)
              </label>
              <input
                id="obs-depth"
                type="number"
                min="0"
                max="500"
                step="0.5"
                value={depthM}
                onChange={(e) => setDepthM(e.target.value)}
                placeholder="e.g., 12"
                className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2 text-sm text-slate-100 outline-none focus:border-teal-400"
              />
            </div>
          </div>

          <div>
            <label htmlFor="obs-health" className="mb-1.5 block text-sm font-medium text-teal-100">
              Coral health status
            </label>
            <select
              id="obs-health"
              value={health}
              onChange={(e) => setHealth(e.target.value)}
              className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-teal-400"
            >
              <option value="healthy">Healthy</option>
              <option value="bleached">Bleached</option>
              <option value="diseased">Diseased</option>
              <option value="dead">Dead</option>
            </select>
          </div>

          <div>
            <label htmlFor="obs-notes" className="mb-1.5 block text-sm font-medium text-teal-100">
              Notes
            </label>
            <textarea
              id="obs-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Water visibility, bleaching coverage, nearby debris…"
              className="w-full rounded-xl border border-teal-900/60 bg-[#061a22] px-3 py-2 text-sm text-slate-100 outline-none focus:border-teal-400"
            />
          </div>
        </section>

        {/* Right: Mini-map Geotag confirmation */}
        <section className="flex flex-col justify-between space-y-4 rounded-2xl border border-teal-900/50 bg-[#071f26] p-6">
          <div>
            <h2 className="font-serif text-lg font-bold text-teal-100">Confirm location</h2>
            <p className="mt-1 text-xs text-teal-200/80">{geoNotice}</p>

            <div className="mt-3 h-72 overflow-hidden rounded-xl border border-teal-900/60">
              <MapContainer center={[coords.lat, coords.lng]} zoom={5} className="h-full w-full bg-[#06222a]">
                <TileLayer
                  attribution="&copy; Esri"
                  url="https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/{z}/{y}/{x}"
                />
                <MiniMapEvents position={coords} onChange={setCoords} />
              </MapContainer>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="lat-input" className="mb-1 block text-xs text-slate-400">Latitude</label>
                <input
                  id="lat-input"
                  type="number"
                  step="0.0001"
                  min="-90"
                  max="90"
                  value={coords.lat}
                  onChange={(e) => setCoords((c) => ({ ...c, lat: Number(e.target.value), source: 'manual' }))}
                  className="w-full rounded-lg border border-teal-900/60 bg-[#061a22] px-3 py-1.5 text-sm text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="lng-input" className="mb-1 block text-xs text-slate-400">Longitude</label>
                <input
                  id="lng-input"
                  type="number"
                  step="0.0001"
                  min="-180"
                  max="180"
                  value={coords.lng}
                  onChange={(e) => setCoords((c) => ({ ...c, lng: Number(e.target.value), source: 'manual' }))}
                  className="w-full rounded-lg border border-teal-900/60 bg-[#061a22] px-3 py-1.5 text-sm text-slate-100"
                />
              </div>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            {error && (
              <p role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-200">
                {error}
              </p>
            )}
            {successMsg && (
              <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-200">
                {successMsg}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-teal-500 py-3 text-sm font-semibold text-[#042128] transition hover:bg-teal-400 disabled:opacity-50"
            >
              {submitting ? 'Stripping EXIF & uploading…' : 'Submit coral observation'}
            </button>
          </div>
        </section>
      </form>
    </main>
  );
}
