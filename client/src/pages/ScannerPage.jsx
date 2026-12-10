import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { createDetection } from '../api/detectionApi';

export default function ScannerPage() {
  const { user, loading: authLoading } = useAuth();
  const inputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [location, setLocation] = useState({ latitude: '', longitude: '' });
  const [depthMeters, setDepthMeters] = useState('');
  const [waterTempCelsius, setWaterTempCelsius] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const chooseFile = (selected) => {
    if (!selected) return;
    setFile(selected);
    setResult(null);
    setError('');
    setPreview(URL.createObjectURL(selected));
  };

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      setError('Geolocation is not supported by this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => setLocation({
        latitude: String(coords.latitude),
        longitude: String(coords.longitude),
      }),
      () => setError('Could not read your current location.')
    );
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!file) {
      setError('Choose or capture an image first.');
      return;
    }

    const formData = new FormData();
    formData.append('image', file);
    if (location.latitude && location.longitude) {
      formData.append('latitude', location.latitude);
      formData.append('longitude', location.longitude);
    }
    if (depthMeters !== '') formData.append('depthMeters', depthMeters);
    if (waterTempCelsius !== '') formData.append('waterTempCelsius', waterTempCelsius);

    setSubmitting(true);
    setError('');
    try {
      const response = await createDetection(formData);
      setResult(response.data?.data || response.data);
    } catch (requestError) {
      const message = requestError.response?.data?.message || '';
      setError(
        /no inference provider available/i.test(message)
          ? 'Hugging Face does not host this model for serverless inference. Deploy it as a Hugging Face Inference Endpoint and set HF_ENDPOINT_URL in server/.env.'
          : message || 'The AI scan could not be completed.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (authLoading) {
    return <main className="mx-auto max-w-5xl px-4 py-16 text-slate-300">Loading...</main>;
  }

  if (!user) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16 text-center">
        <h1 className="font-serif text-3xl font-bold">Sign in to use AI Scanner</h1>
        <p className="mt-3 text-slate-500">Saved scans are linked to an authenticated Reefwatch account.</p>
        <Link to="/login" className="mt-6 inline-block rounded-full bg-teal-500 px-6 py-3 font-semibold text-white">
          Sign in
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <header className="mb-6">
        <h1 className="font-serif text-3xl font-bold tracking-tight">AI Coral &amp; Species Scanner</h1>
        <p className="mt-1 text-sm text-slate-500">
          Upload a reef image. Species predictions use the configured Hugging Face service; bleaching and plastic models run locally when enabled. The first local scan may take a few minutes to download and load models. Results appear on the map when coordinates are provided.
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_0.8fr]">
        <form onSubmit={submit} className="rounded-2xl border border-teal-900/40 bg-[#071f26] p-5">
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            className="hidden"
            onChange={(event) => chooseFile(event.target.files?.[0])}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex h-64 w-full items-center justify-center overflow-hidden rounded-xl border border-dashed border-teal-500/50 bg-[#061a22]"
          >
            {preview ? (
              <img src={preview} alt="Selected reef scan" className="h-full w-full object-contain" />
            ) : (
              <span className="text-teal-200">Choose or capture an image</span>
            )}
          </button>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-slate-300">
              Latitude
              <input value={location.latitude} onChange={(event) => setLocation((current) => ({ ...current, latitude: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-700 bg-[#061a22] px-3 py-2" />
            </label>
            <label className="text-sm text-slate-300">
              Longitude
              <input value={location.longitude} onChange={(event) => setLocation((current) => ({ ...current, longitude: event.target.value }))} className="mt-1 w-full rounded-lg border border-slate-700 bg-[#061a22] px-3 py-2" />
            </label>
            <label className="text-sm text-slate-300">
              Depth (meters)
              <input type="number" min="0" value={depthMeters} onChange={(event) => setDepthMeters(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-[#061a22] px-3 py-2" />
            </label>
            <label className="text-sm text-slate-300">
              Water temperature (°C)
              <input type="number" value={waterTempCelsius} onChange={(event) => setWaterTempCelsius(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-[#061a22] px-3 py-2" />
            </label>
          </div>

          <div className="mt-4 flex flex-wrap gap-3">
            <button type="button" onClick={useCurrentLocation} className="rounded-full border border-teal-600/50 px-4 py-2 text-sm text-teal-300">
              Use current location
            </button>
            <button type="submit" disabled={submitting} className="rounded-full bg-teal-500 px-5 py-2 font-semibold text-white disabled:opacity-50">
              {submitting ? 'Scanning...' : 'Run AI scan'}
            </button>
          </div>
          {error && <p className="mt-4 rounded-lg bg-red-950/40 p-3 text-sm text-red-300">{error}</p>}
        </form>

        <aside className="rounded-2xl border border-teal-900/40 bg-[#071f26] p-5">
          <h2 className="font-serif text-xl font-bold">AI results</h2>
          {!result && <p className="mt-3 text-sm text-slate-500">No scan results yet.</p>}
          {result?.detections?.map((detection, index) => (
            <div key={`${detection.label}-${index}`} className="mt-3 rounded-xl border border-teal-900/40 p-3">
              <div className="flex items-center justify-between gap-3">
                <b>{detection.label}</b>
                <span className="text-sm text-teal-300">{Math.round(detection.confidence * 100)}%</span>
              </div>
            </div>
          ))}
          {result?.analysisResults?.coralBleaching && (
            <div className="mt-3 rounded-xl border border-amber-900/40 p-3">
              <b>Coral bleaching</b>
              <p className="mt-1 text-sm">
                {result.analysisResults.coralBleaching.label === 'CORAL_BL'
                  ? 'Bleached-coral class'
                  : 'Healthy-coral class'}
                {' · '}
                {Math.round(result.analysisResults.coralBleaching.confidence * 100)}%
              </p>
              <p className="mt-2 text-xs text-slate-500">
                Whole-image classification; it does not check whether the image contains coral or outline affected areas.
              </p>
            </div>
          )}
          {result?.analysisResults?.plastic && (
            <div className="mt-3 rounded-xl border border-cyan-900/40 p-3">
              <b>Plastic detections</b>
              {result.analysisResults.plastic.detections.length === 0 ? (
                <p className="mt-1 text-sm text-slate-400">No plastic objects detected.</p>
              ) : (
                result.analysisResults.plastic.detections.map((detection, index) => (
                  <p key={`${detection.label}-${index}`} className="mt-1 text-sm">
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
              <p className="mt-2 text-xs text-slate-500">
                Boxes are pixel coordinates in this image, not map locations.
              </p>
            </div>
          )}
          {result && (
            result.metadata?.location ? (
              <Link to="/dashboard" className="mt-5 inline-block text-sm font-semibold text-teal-300">
                View saved scan on map →
              </Link>
            ) : (
              <p className="mt-4 text-sm text-slate-400">
                Scan saved. Add latitude and longitude to show it on the map.
              </p>
            )
          )}
        </aside>
      </div>
    </main>
  );
}
