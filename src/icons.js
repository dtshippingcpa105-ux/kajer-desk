const paths = {
  scan: '<path d="M9 3H5a2 2 0 0 0-2 2v4m12-6h4a2 2 0 0 1 2 2v4m0 6v4a2 2 0 0 1-2 2h-4m-6 0H5a2 2 0 0 1-2-2v-4M8 9h8m-8 3h8m-8 3h5"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  back: '<path d="M20 12H5m6-6-6 6 6 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  shield: '<path d="M12 22s7-3.6 7-10V5l-7-3-7 3v7c0 6.4 7 10 7 10Z"/><path d="m9 12 2 2 4-4"/>',
  file: '<path d="M13 2H5a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V10Z"/><path d="M13 2v8h8m-14 5h10m-10 3h7"/>',
  compress: '<path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M13 2v7h7M8 12l2 2-2 2m8-4-2 2 2 2m-6-2H7m7 0h3"/>',
  imagePdf: '<rect x="3" y="3" width="14" height="13" rx="2"/><circle cx="7.5" cy="7.5" r="1"/><path d="m3 13 4-3 3 2 3-3 4 4m-10 6v1a1 1 0 0 0 1 1h11a2 2 0 0 0 2-2V8a1 1 0 0 0-1-1h-1"/>',
  merge: '<rect x="3" y="3" width="7" height="8" rx="1.5"/><rect x="14" y="3" width="7" height="8" rx="1.5"/><path d="M6.5 14v1a2 2 0 0 0 2 2H12m5.5-3v1a2 2 0 0 1-2 2H12m0 0v4m-2-2 2 2 2-2"/>',
  pdfImage: '<path d="M13 2H5a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h3M13 2v6h6m-6-6 6 6"/><rect x="9" y="11" width="13" height="10" rx="2"/><circle cx="13" cy="14.5" r=".7"/><path d="m9 19 4-2 2 1 3-2 4 3"/>',
  longImage: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M6 9h12M6 15h12M9 5.5h4m-4 6.5h6m-6 6.5h5"/>',
  pen: '<path d="M3 21c3-1 5-4 7-4s1 3 3 3 3-2 4-3"/><path d="m14 4 6 6-8 8H6v-6Z"/><path d="m12 6 6 6"/>',
  print: '<path d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="9" rx="2"/><path d="M7 14h10v7H7Z"/><path d="M17 11.5h.01"/>',
  crop: '<path d="M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13"/>',
  id: '<rect x="2" y="5" width="20" height="14" rx="2"/><circle cx="8" cy="10" r="2"/><path d="M5 16v-.6c0-1 1.3-1.9 3-1.9s3 .9 3 1.9v.6m3-6h5m-5 4h4"/>',
  text: '<path d="M3 8V5h11v3M8.5 5v14m-3 0h6m2-6a3.5 3.5 0 0 1 6-1v7m0-4h-3a2 2 0 0 0 0 4 3 3 0 0 0 3-2"/>',
  organize: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  upload: '<path d="M6 20h12a3 3 0 0 0 3-3v-2M3 15v2a3 3 0 0 0 3 3m6-5V4m-4 4 4-4 4 4"/>',
  download: '<path d="M6 20h12a3 3 0 0 0 3-3v-2M3 15v2a3 3 0 0 0 3 3m6-13v9m-4-4 4 4 4-4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.7"/><path d="m3 17 5-4 4 3 4-5 5 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  rotate: '<path d="M4 11a8 8 0 1 1 2.1 6.5M4 5v6h6"/>',
  eye: '<path d="M2 12s3.7-6 10-6 10 6 10 6-3.7 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  star: '<path d="m12 2 3.1 6.3 7 1-5 4.9 1.1 7-6.2-3.3-6.2 3.3 1.1-7-5-4.9 7-1Z"/>',
  history: '<path d="M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l3 2"/>',
  home: '<path d="M3 10 12 3l9 7v10H15v-7H9v7H3Z"/>',
  moon: '<path d="M20.9 13A9 9 0 0 1 11 3.1 9 9 0 1 0 20.9 13Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>'
};

export function icon(name) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${paths[name] ?? paths.file}</svg>`;
}
