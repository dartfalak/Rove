export function getAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const token =
    typeof window !== 'undefined'
      ? localStorage.getItem('rove_auth_token') || localStorage.getItem('uniride_auth_token') || ''
      : '';
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}
