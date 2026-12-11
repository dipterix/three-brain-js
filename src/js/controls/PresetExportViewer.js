import download from 'downloadjs';
import { CONSTANTS } from '../core/constants.js';
import { exportViewerHTML } from '../formats/exportViewerHTML.js';

// "Download Viewer (HTML)": saves this viewer as one HTML file, with the files
// dropped on it and how it looks now (see `exportViewerHTML`)

function registerPresetExportViewer( ViewerControlCenter ) {

  ViewerControlCenter.prototype.addPreset_exportViewer = function() {
    const folderName = CONSTANTS.FOLDERS[ 'export-viewer' ];
    // one at a time: a second click while a large scene is written does nothing
    let exporting = false;

    this.gui.addController( "Download Viewer (HTML)", async () => {
      if( exporting ) { return; }
      exporting = true;
      try {
        const { blob, title } = await exportViewerHTML( this.app, {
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
        download( blob, `${ name }-${ stamp }.html`, "text/html" );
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
    }, {
      folderName : folderName,
      tooltip    : {
        description : "Save this viewer, with the files you dropped and its current view, " +
          "as one HTML file.",
      },
    });
  };

  return ViewerControlCenter;
}

export { registerPresetExportViewer };
