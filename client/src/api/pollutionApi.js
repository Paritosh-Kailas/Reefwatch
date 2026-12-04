import axiosInstance from './axiosInstance';

export const getPollutionMap = (params = {}) =>
  axiosInstance.get('/pollution/map', { params });

export const getPollutionStats = () =>
  axiosInstance.get('/pollution/stats');

export const getCoralReefsByBbox = (params = {}) =>
  axiosInstance.get('/reefs', { params });

export const getCommunityCorals = (params = {}) =>
  axiosInstance.get('/community-corals', { params });
