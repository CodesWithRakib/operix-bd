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
    resetUiContext(state) {
      state.activeTenantId = null;
    },
    toggleSidebar(state) {
      state.sidebarCollapsed = !state.sidebarCollapsed;
    },
  },
});

export const { setActiveTenantId, resetUiContext, toggleSidebar } = uiSlice.actions;
export const uiReducer = uiSlice.reducer;
