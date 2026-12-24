// Client copies of the map aggregates' length limits, which
// packages/domain/src/map/{GameMap,Marker,Territory}.ts enforce but do not
// export. Without them a long name or description only surfaced as a server
// error after Save.
export const MAX_MAP_NAME_LENGTH = 255;
export const MAX_MAP_FEATURE_NAME_LENGTH = 255;
export const MAX_MAP_FEATURE_DESCRIPTION_LENGTH = 1000;
