import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Operix BD — E-Commerce Operations Platform',
    short_name: 'Operix BD',
    description:
      'Multi-tenant managed e-commerce operations and omnichannel customer support platform for Bangladeshi online sellers.',
    start_url: '/login',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#f8fafc',
    theme_color: '#0f766e',
    lang: 'en',
    categories: ['business', 'productivity', 'shopping'],
    icons: [
      {
        src: '/icons/icon-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    shortcuts: [
      {
        name: 'Sign in',
        short_name: 'Sign in',
        description: 'Sign in to Operix BD',
        url: '/login',
        icons: [{ src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Operations Workspace',
        short_name: 'Workspace',
        description: 'Open Operix BD staff workspace',
        url: '/app/dashboard',
        icons: [{ src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'Seller Portal',
        short_name: 'Portal',
        description: 'Open Operix BD seller portal',
        url: '/portal/dashboard',
        icons: [{ src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png' }],
      },
    ],
  };
}
