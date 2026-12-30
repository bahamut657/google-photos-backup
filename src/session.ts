// Whether the Google session of the profile is usable, judged from where Google Photos ends up once opened.
// Shared by every process that opens the library: the run, the login and the search of the oldest photo.

export const sessionInvalidExitCode = 3

export const sessionInvalidMessage =
  'The Google session is missing or expired: log in again (npm run setup, or "Collega Google Foto" in the web page) and then run the tool again.'

// Without a valid session Google Photos redirects elsewhere (its presentation page or the sign-in page)
export const isSessionValid = (finalUrl: string): boolean => new URL(finalUrl).host === 'photos.google.com'
