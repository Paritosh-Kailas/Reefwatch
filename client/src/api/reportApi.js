import axiosInstance from './axiosInstance';

export const getAllReports = () => axiosInstance.get('/reports');
export const getReportById = (id) => axiosInstance.get(`/reports/${id}`);
export const generateResearchReport = (payload) => axiosInstance.post('/reports/generate', payload);
export const deleteReport = (id) => axiosInstance.delete(`/reports/${id}`);
export const downloadReportPdf = (id) =>
  axiosInstance.get(`/reports/${id}/pdf`, { responseType: 'blob' });
