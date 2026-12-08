import axiosInstance from './axiosInstance';

export const createDetection = (formData) =>
  axiosInstance.post('/detections', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });

export const getDetectionMap = () => axiosInstance.get('/detections/map');
