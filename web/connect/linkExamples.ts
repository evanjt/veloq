// What the Connect page needs on its first load about the example flow: where the page that
// explains it is, and whether it is offered. The examples themselves load with the panel.

import publishedFile from './linkPublished.json';

export const GETTING_STARTED_URL = 'https://veloq.fit/api/start/';

/**
 * Whether veloq is on a package index. The setups install what a release publishes, so the
 * panel that offers them is shown only once it is. The value is the example manifest's
 * `published` flag, which the getting-started page is rendered from too.
 */
export const PACKAGE_PUBLISHED: boolean = publishedFile.published;
