import { createApp } from 'vue';
import App from './App';
import '@focess/ui/style.css';
import './index.css';
import { initTheme } from './lib/theme';

initTheme();
createApp(App).mount('#root');
