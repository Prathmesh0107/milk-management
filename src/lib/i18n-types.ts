export type Lang3 = 'en' | 'hi' | 'mr';
/** The only part of an i18next instance the registration functions need (lets them be tested without i18next). */
export interface ResourceRegistry { addResourceBundle(lng: string, ns: string, resources: unknown, deep?: boolean, overwrite?: boolean): unknown }
