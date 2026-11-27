'use client';

import { useRef, type ReactNode } from 'react';
import { Provider } from 'react-redux';
import { SerwistProvider } from '@serwist/turbopack/react';
import { type AppStore, makeStore } from '../store';

export function StoreProvider({ children }: { children: ReactNode }) {
  const storeRef = useRef<AppStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = makeStore();
  }
  return (
    <Provider store={storeRef.current}>
      <SerwistProvider swUrl="/serwist/sw.js" options={{ scope: '/' }}>
        {children}
      </SerwistProvider>
    </Provider>
  );
}
