import '@fontsource-variable/outfit';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { PwaUpdate } from './PwaUpdate';
import './app.css';

const root = document.getElementById('root');
if (!root) throw new Error('Aetheria mount point is missing.');

createRoot(root).render(<><App /><PwaUpdate /></>);
