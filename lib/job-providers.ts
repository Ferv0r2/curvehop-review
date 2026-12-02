/** Regular collectors, shared by stored jobs and discovered source registration. */
export const providers = ["greenhouse", "lever", "greeting", "workday", "ashby"] as const;
export type Provider = (typeof providers)[number];
