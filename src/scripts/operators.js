import { initOperatorLibrary } from '../features/operators/operator-library.js';
import { initFigureViewer } from '../features/figures/figure-viewer.js';
import { readData } from '../lib/static-data.js';
import { initRecordReader } from '../features/operators/record-reader.js';
import { sitePath } from '../lib/routes.js';
import { loadSiteHistory } from '../features/history/site-history.js';

const openImage = initFigureViewer();
const recordReader = initRecordReader();
window.addEventListener('popstate', recordReader.restoreHistory);

initOperatorLibrary(
  () => readData('data/catalog.json'),
  (id, index) => location.assign(sitePath(`reader/#${id}/${index}`)),
  { standalone: true, openImage, readRecord: recordReader.open, loadHistory: loadSiteHistory },
);
