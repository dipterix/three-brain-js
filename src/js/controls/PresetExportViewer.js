import download from 'downloadjs';
import { CONSTANTS } from '../core/constants.js';
// `exportViewerJSON` is kept for the button commented out below
import { exportViewerHTML, exportViewerJSON } from '../formats/exportViewerHTML.js';
import { exportNVDocument } from '../formats/exportNVDocument.js';
import { exportScene } from '../formats/exportScene.js'
import { getMaxTextureSize } from '../core/createRenderer.js';
import { bidsFileName } from '../utils/bidsFileName.js';

// One row near the end of "Export Settings", "Download Viewer [GLTF][HTML][NVD]"
// (only the controller-state rows come after it); each button is its own
// controller:
// "Download GLTF": the 3D scene as a GLB file (see `exportScene`);
// "Download Viewer (HTML)": saves this viewer as one HTML file, with the files
// dropped on it and how it looks now (see `exportViewerHTML`);
// "Download NiiVue Document (NVD)": what the viewer shows, as a NiiVue
// document (see `exportNVDocument`);
// "Download Viewer (JSON)" (commented out for now): the same document as the
// HTML file, as one JSON file

function registerPresetExportViewer( ViewerControlCenter ) {

  ViewerControlCenter.prototype.addPreset_exportViewer = function() {
    const folderName = CONSTANTS.FOLDERS[ 'export-viewer' ];
    // one at a time: a second click while a large scene is written does nothing
    let exporting = false;

    const save = async ( write, extension, mimeType ) => {
      if( exporting ) { return; }
      exporting = true;
      try {
        const { blob } = await write( this.app, {
          onProgress : ( message, progress ) => {
            this.app.setProgressBar({ progress, message });
          },
        });
        // e.g. sub-yael_demo_001_datetime-20261211T180000_viewer.html
        const fileName = bidsFileName({
          subject   : this.canvas.get_state( "target_subject", "Unknown" ),
          suffix    : "viewer",
          extension : extension,
        });
        download( blob, fileName, mimeType );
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

    const ctrlGLTF = this.gui.addController( "Download GLTF", async () => {
      await this.canvas.rendererInitialized;
      const scene = this.canvas.cloneForExporter();
      exportScene(
        scene,
        "GLB",
        {
          maxTextureSize: getMaxTextureSize( this.canvas.main_renderer ),
          // e.g. sub-yael_demo_001_datetime-20261211T180000_scene.glb
          fileName: bidsFileName({
            subject   : this.canvas.get_state( "target_subject", "Unknown" ),
            suffix    : "scene",
            extension : "glb",
          }),
        }
      );
    }, {
      folderName : folderName,
      moreArgs   : { label : "Download Viewer", title : "GLTF" },
      tooltip    : {
        description : "Download the 3D scene as a GLB file, to open in other 3D software.",
      },
    });

    const ctrlHTML = this.gui.addController( "Download Viewer (HTML)", () => save( exportViewerHTML, "html", "text/html" ), {
      folderName : folderName,
      moreArgs   : { title : "HTML" },
      tooltip    : {
        description : "Save this viewer, with the files you dropped and its current view, " +
          "as one HTML file. Open it in a browser, or drop it on a viewer.",
      },
    });

    const ctrlNVD = this.gui.addController( "Download NiiVue Document (NVD)", () => save( exportNVDocument, "nvd", "application/json" ), {
      folderName : folderName,
      moreArgs   : { title : "NVD" },
      tooltip    : {
        description : "Save what this viewer shows as a NiiVue document (.nvd), which NiiVue opens.",
      },
    });

    // Hidden for now: the JSON download
    // this.gui.addController( "Download Viewer (JSON)", () => save( exportViewerJSON, "json", "application/json" ), {
    //   folderName : folderName,
    //   tooltip    : {
    //     description : "Save this viewer as one JSON file: the document the HTML file holds, " +
    //       "with every file inline. Drop it on a viewer to open it.",
    //   },
    // });

    this.gui.layoutButtonRow([ ctrlGLTF, ctrlHTML, ctrlNVD ]);
  };

  return ViewerControlCenter;
}

export { registerPresetExportViewer };
