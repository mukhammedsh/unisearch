interface UniSearchAiFunctions {
  fit?: string;
  chance?: string;
  [key: string]: string | undefined;
}

interface Window {
  API_BASE_URL?: string;
  APP_VERSION?: string;
  APP_DEBUG?: boolean;
  APP_USE_PRETTY_URLS?: boolean;
  APP_STATIC_SNAPSHOT?: boolean | string;
  IS_LOCAL_DEV?: boolean;
  AI_FUNCTIONS?: UniSearchAiFunctions;
}
