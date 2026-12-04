import axiosInstance from './axiosInstance';

export const getDensityMap = (params = {}) => axiosInstance.get('/density/map', { params });
export const getDensityStats = () => axiosInstance.get('/density/stats');
export const uploadDensityCsv = (formData) =>
  axiosInstance.post('/density/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
