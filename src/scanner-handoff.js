let pendingSignature;

export function sendJobSignature(blob) {
  pendingSignature = new File([blob], 'scanned-signature.png', { type: 'image/png' });
  location.hash = 'job-photo';
}

export function takeJobSignature() {
  const file = pendingSignature;
  pendingSignature = undefined;
  return file;
}
