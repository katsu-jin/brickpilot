import { render } from 'preact';
import { SimPage } from './SimPage';
import '../styles/tokens.css';
import './sim.css';

const root = document.getElementById('sim');
if (root) render(<SimPage />, root);
