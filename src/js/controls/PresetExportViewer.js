import download from 'downloadjs';
import { CONSTANTS } from '../core/constants.js';
import { exportViewerHTML, exportViewerJSON } from '../formats/exportViewerHTML.js';
import { exportNVDocument } from '../formats/exportNVDocument.js';

// "Download Viewer (HTML)": saves this viewer as one HTML file, with the files
// dropped on it and how it looks now (see `exportViewerHTML`);
// "Download Viewer (JSON)": the same document as one JSON file;
// "Download NiiVue Document (NVD)": what the viewer shows, as a NiiVue document
// (see `exportNVDocument`)

function registerPresetExportViewer( ViewerControlCenter ) {

  ViewerControlCenter.prototype.addPreset_exportViewer = function() {
    const folderName = CONSTANTS.FOLDERS[ 'export-viewer' ];
    // one at a time: a second click while a large scene is written does nothing
    let exporting = false;

    const save = async ( write, extension, mimeType ) => {
      if( exporting ) { return; }
      exporting = true;
      try {
        const { blob, title } = await write( this.app, {
          onProgress : ( message, progress ) => {
            this.app.setProgressBar({ progress, message });
          },
        });
        // the title and the local time, e.g. yael_demo_001-20261211-180000.html
        const now = new Date();
        const pad = ( n ) => String( n ).padStart( 2, "0" );
        const stamp = `${ now.getFullYear() }${ pad( now.getMonth() + 1 ) }${ pad( now.getDate() ) }-` +
          `${ pad( now.getHours() ) }${ pad( now.getMinutes() ) }${ pad( now.getSeconds() ) }`;
        const name = title.replaceAll( /[^A-Za-z0-9._-]+/g, "_" ) || "threeBrain_viewer";
        download( blob, `${ name }-${ stamp }.${ extension }`, mimeType );
      } catch (e) {
        console.error( e );
        this.app.setProgressBar({
          progress  : 100,
          message   : `Cannot save the viewer: ${ e?.message ?? e }`,
          autoHide  : false,
        });
      } finally {
        exporting = false;
      }
    };

    this.gui.addController( "Download Viewer (HTML)", () => save( exportViewerHTML, "html", "text/html" ), {
      folderName : folderName,
      tooltip    : {
        description : "Save this viewer, with the files you dropped and its current view, " +
          "as one HTML file. Open it in a browser, or drop it on a viewer.",
      },
    });

    this.gui.addController( "Download Viewer (JSON)", () => save( exportViewerJSON, "json", "application/json" ), {
      folderName : folderName,
      tooltip    : {
        description : "Save this viewer as one JSON file: the document the HTML file holds, " +
          "with every file inline. Drop it on a viewer to open it.",
      },
    });

    this.gui.addController( "Download NiiVue Document (NVD)", () => save( exportNVDocument, "nvd", "application/json" ), {
      folderName : folderName,
      tooltip    : {
        description : "Save what this viewer shows as a NiiVue document (.nvd), which NiiVue opens.",
      },
    });
  };

  return ViewerControlCenter;
}

export { registerPresetExportViewer };
