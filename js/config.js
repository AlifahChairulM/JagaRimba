export const APP_CONFIG = {
  DEFAULT_CENTER: [-2.5489, 118.0149], // Tengah Indonesia
  DEFAULT_ZOOM: 5,
  LOGISTIC_RADIUS_METERS: 25000,       // Batas pencarian sumber air & posko: 25 km
  STORAGE_REPORTS_KEY: 'jagarimba_encrypted_reports_v1',
  SESSION_OFFICER_KEY: 'jagarimba_officer_session',
  CRYPTO_PASSPHRASE: 'JAGARIMBA-GEOINT-AES256-KEY-2026',
  OFFICER_ACCOUNTS: [
    { username: 'petugas1', password: '123', fullName: 'Komandan Regu Manggala Agni' },
    { username: 'admin', password: '123', fullName: 'Operator Posko Karhutla' }
  ]
};