import axios from 'axios';

// In production on Vercel, requests go to /api/* which vercel.json proxies
// directly to the Render backend (avoids CORS issues on preview URLs).
// Locally, Vite's dev proxy forwards /api/* to http://localhost:5000.
const baseURL = import.meta.env.VITE_API_BASE_URL || '/api';

const axiosInstance = axios.create({
  baseURL,
  timeout: 65000, // 65s to accommodate Render free-tier cold starts
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

// Attach JWT from localStorage automatically
axiosInstance.interceptors.request.use((config) => {
  const token = localStorage.getItem('rw_token');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Global error handling
axiosInstance.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401) {
      localStorage.removeItem('rw_token');
    }
    return Promise.reject(err);
  }
);

export default axiosInstance;
