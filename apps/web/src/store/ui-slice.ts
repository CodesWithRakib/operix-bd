import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export interface UiState {
  activeTenantId: string | null;
  sidebarCollapsed: boolean;
}

const initialState: UiState = {
  activeTenantId: null,
  sidebarCollapsed: false,
};

export const uiSlice = createSlice({
  name: 'ui',
  initialState,
  reducers: {
    setActiveTenantId(state, action: PayloadAction<string | null>) {
      state.activeTenantId = action.payload;
    },
    toggleSidebar(state) {
      state.sidebarCollapsed = !state.sidebarCollapsed;
    },
  },
});

export const { setActiveTenantId, toggleSidebar } = uiSlice.actions;
export const uiReducer = uiSlice.reducer;
