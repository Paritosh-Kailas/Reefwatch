import axiosInstance from './axiosInstance';

export const createDetection = (formData) =>
  axiosInstance.post('/detections', formData, {
    timeout: 20 * 60 * 1000,
    headers: { 'Content-Type': 'multipart/form-data' },
  });

export const getDetectionMap = () => axiosInstance.get('/detections/map');
