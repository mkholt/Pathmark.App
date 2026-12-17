import roadMark from '@pathmark/brand/roadmark.svg?url';
import type { Page } from './site';
import { App } from './app';
import './public.css';

// Vite preview is a draft. The deployed server renders this view with its host settings.
export const previewSite = {
  origin: import.meta.env.DEV ? 'https://localhost:5174' : '',
  operator: '',
  email: '',
};
export function PublicPreview({ page }: { page: Page }) {
  return <App page={page} site={previewSite} roadMark={roadMark} />;
}
