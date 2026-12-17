import { createRoot } from 'react-dom/client';
import { App } from './app';
import './styles.css';
const element = document.getElementById('root');
if (!element) throw new Error('Missing review root');
createRoot(element).render(<App />);
