import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import type { HealthLiveResponse, HealthReadyResponse, SuccessEnvelope } from '@operix/contracts';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000/api/v1';

export const apiSlice = createApi({
  reducerPath: 'api',
  baseQuery: fetchBaseQuery({
    baseUrl: API_BASE_URL,
    credentials: 'include',
    prepareHeaders: (headers) => {
      headers.set('X-Request-Id', crypto.randomUUID());
      return headers;
    },
  }),
  tagTypes: ['Health'],
  endpoints: (builder) => ({
    getApiLive: builder.query<SuccessEnvelope<HealthLiveResponse>, void>({
      query: () => '/health/live',
      providesTags: ['Health'],
    }),
    getApiReady: builder.query<SuccessEnvelope<HealthReadyResponse>, void>({
      query: () => '/health/ready',
      providesTags: ['Health'],
    }),
  }),
});

export const { useGetApiLiveQuery, useGetApiReadyQuery } = apiSlice;
