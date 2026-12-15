/** Where the app loads someone's profile picture, or null for the default
 *  (generated in the app from the user id). `v` changes on every upload, so the
 *  image can be cached for good. Relative to the API base, e.g. "/v1/avatars/<id>?v=...". */
export const avatarUrl = (id: string, avatarAt?: Date | null) => (avatarAt ? `/v1/avatars/${id}?v=${avatarAt.getTime()}` : null);
