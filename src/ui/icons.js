// A consistent 24px outline set for traffic and analysis controls.
const shapes = {
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  document: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  map: '<path d="M12 22s6-5 6-12a6 6 0 1 0-12 0c0 7 6 12 6 12Z"/><circle cx="12" cy="10" r="2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  signal: '<rect x="7" y="2" width="10" height="20" rx="3"/><circle cx="12" cy="6" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="18" r="1"/>',
  pulse: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  chart: '<path d="M3 3v18h18M8 17v-4m5 4V8m5 9V5"/>',
  network: '<circle cx="5" cy="12" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="m7 11 10-5M7 13l10 5"/>',
  wallet: '<path d="M19 8V5H4v14h16v-4M4 8h16v7h-5a3.5 3.5 0 0 1 0-7zm12 3.5h.01"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  alert: '<path d="M12 3 2 21h20L12 3zm0 6v5m0 3h.01"/>',
  upload: '<path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4"/>',
  logout: '<path d="M10 4H5v16h5m4-12 4 4-4 4m-5-4h9"/>',
  eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  "eye-off": '<path d="m3 3 18 18M10 6a11 11 0 0 1 2 0c6.5 0 10 6 10 6a15 15 0 0 1-3 3.5M6 7.5A15 15 0 0 0 2 12s3.5 6 10 6c1 0 2-.15 3-.45"/>',
  dashboard: '<rect x="3" y="3" width="8" height="7" rx="1"/><rect x="15" y="3" width="6" height="11" rx="1"/><rect x="3" y="14" width="8" height="7" rx="1"/><rect x="15" y="18" width="6" height="3" rx="1"/>',
  user: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/>',
};

export function icon(name) {
  return `<svg class="icon" data-icon="${name}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${shapes[name]}</svg>`;
}
