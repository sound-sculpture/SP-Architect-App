import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './fonts.css';
import './index.css';
import { installNativeMidiShim } from './audio/midiShim';

// iPad: expose CoreMIDI as Web MIDI before the engine looks for it.
installNativeMidiShim();

createRoot(document.getElementById('root')!).render(<App />);
