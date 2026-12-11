import { CONSTANTS } from '../core/constants.js';
import { extractFilesFromDropEvent } from '../utils/extractFiles.js'

// 13. electrode visibility, highlight, groups
// 14. electrode mapping
// 16. Highlight selected electrodes and info

const clearAllVolumeEvent = { type : "viewerApp.dragdrop.clearAllVolumes" };
const clearAllSurfaceEvent = { type : "viewerApp.dragdrop.clearAllSurfaces" };
const clearAllTractEvent = { type : "viewerApp.dragdrop.clearAllTracts" };

function registerDragNDropFile( ViewerControlCenter ){

  ViewerControlCenter.prototype.addPreset_dragdrop = function(){
    const folderName = CONSTANTS.FOLDERS[ 'dragdrop' ];
    const dndctrl = this.gui.addController( "Dragdrop Uploader", () => {}, {
      folderName : folderName,
      tooltip : {
        description : "Drop files here to add them to the viewer: volumes, surfaces, " +
          "streamlines, electrode tables or color maps.",
      },
    } );

    const folder = this.gui.getFolder( folderName );
    folder.domElement.classList.add("threejs-control-ensure-width");
    folder.open();

    const $dragdropWrapper = document.createElement("div");
    $dragdropWrapper.style.display = "flex";
    $dragdropWrapper.style.alignItems = "center";
    // $dragdropWrapper.style.width = "100%";
    $dragdropWrapper.style.minHeight = "80px";
    $dragdropWrapper.style.border = "1px dashed var(--tp-blade-foreground-color)";
    $dragdropWrapper.style.backgroundColor = "var(--tp-base-background-color)";
    $dragdropWrapper.style.color = "var(--tp-blade-foreground-color)";
    $dragdropWrapper.style.textAlign = "center";
    $dragdropWrapper.style.borderRadius = "1em";
    $dragdropWrapper.style.padding = "0.5em";
    $dragdropWrapper.style.transition = "color 0.3s ease-in-out, background-color 0.3s ease-in-out";

    const $dragdropText = document.createElement("span");
    $dragdropText.style.lineHeight = "var(--widget-height)";
    $dragdropText.innerHTML = "Drag files here<br /><small>Volumes (nii, mgz), surfaces (fs, gii, stl), streamlines (trk, tck, tt), electrode coordinates (csv), colormaps (csv, tsv), ...</small>";
    $dragdropText.style.pointerEvents = "none";
    $dragdropWrapper.appendChild($dragdropText);

    const highLightStyle = () => {
      $dragdropWrapper.style.border = "1px dashed var(--tp-blade-foreground-color)";
      $dragdropWrapper.style.backgroundColor = "var(--tp-blade-foreground-color)";
      $dragdropWrapper.style.color = "var(--tp-base-background-color)";
    }
    const resetStyle = () => {
      $dragdropWrapper.style.border = "1px dashed var(--tp-blade-foreground-color)";
      $dragdropWrapper.style.backgroundColor = "var(--tp-base-background-color)";
      $dragdropWrapper.style.color = "var(--tp-blade-foreground-color)";
    }

    $dragdropWrapper.ondrop = async (ev) => {
      ev.preventDefault();
      resetStyle();
      const files = await extractFilesFromDropEvent(ev);
      while( files.length > 0 ) {
        const file = files.pop();
        try {
          console.debug(`Loading file ${ file.name }`);
          const data = await this.canvas.fileLoader.loadFromResponse( file );
          // with the file, so the viewer keeps it (see `ViewerDocument`)
          await this.app.handleFileData( data, file.name, { file } );
        } catch (e) {
          // catches loadFromResponse errors
          console.error(e);
        }
      }
    };

    $dragdropWrapper.ondragover = (evt) => {
      evt.preventDefault();
      highLightStyle();
    };

    $dragdropWrapper.onmouseleave = (evt) => {
      resetStyle();
    };
    $dragdropWrapper.ondragleave = (evt) => {
      evt.preventDefault();
      resetStyle();
    };

    dndctrl.domElement.replaceChildren($dragdropWrapper);

    const surfaceFolderName = `${folderName} > Configure ROI Surfaces`;

    this.gui.addController(
      "Clear Uploaded Surfaces",
      () => {
        this.dispatchEvent( clearAllSurfaceEvent );
        // the handlers that listen to `clearAllSurfaceEvent`
        this.app.viewerDocument.clearLayers([
          "SurfaceHandler", "SurfaceMeasurementHandler", "SurfaceAnnotationHandler",
        ]);
        this.canvas.needsUpdate = true;
      },
      {
        folderName : surfaceFolderName,
        tooltip : { description : "Remove every surface added by dropping files." },
      }
    );

    this.gui
      .addController(
        "Visibility (all surfaces)",
        "visible", {
          args: ["visible", "hidden"], folderName : surfaceFolderName,
          tooltip : { description : "Show or hide every dropped surface." },
        } )
      .onChange(v => {
        if( typeof v !== "string" || !(v === "visible" || v === "hidden") ) { return; }
        this.dispatchEvent({
          type  : "viewerApp.dragdrop.setVisibleAllSurfaces",
          value : v
        });
      });

    this.gui
      .addController(
        "Opacity (all surfaces)",
        1, {
          folderName : surfaceFolderName,
          tooltip : { description : "Opacity of every dropped surface." },
        } )
      .min(0).max(1)
      .onChange(v => {
        if( !v ) { v = 0; }
        this.dispatchEvent({
          type  : "viewerApp.dragdrop.setOpacityAllSurfaces",
          value : v
        });
      });


    const volumeFolderName = `${folderName} > Configure ROI Volumes`;

    this.gui.addController(
      "Clear Uploaded Volumes",
      () => {
        this.dispatchEvent( clearAllVolumeEvent );
        this.app.viewerDocument.clearLayers([ "VolumeHandler" ]);
        this.updateDataCube2Types();
        this.canvas.needsUpdate = true;
      },
      {
        folderName : volumeFolderName,
        tooltip : { description : "Remove every volume added by dropping files." },
      }
    );

    this.gui
      .addController(
        "Visibility (all volumes)",
        "visible", {
          args: ["visible", "hidden"], folderName : volumeFolderName,
          tooltip : { description : "Show or hide every dropped volume." },
        } )
      .onChange(v => {
        if( typeof v !== "string" || !(v === "visible" || v === "hidden") ) { return; }
        this.dispatchEvent({
          type  : "viewerApp.dragdrop.setVisibleAllVolumes",
          value : v
        });
      });
    this.gui
      .addController(
        "Opacity (all volumes)",
        1, {
          folderName : volumeFolderName,
          tooltip : { description : "Opacity of every dropped volume." },
        } )
      .min(0).max(1)
      .onChange( async (v) => {
        if( !v ) { v = 0; }
        this.gui.getController("Voxel Opacity").setValue( v );

        this.dispatchEvent({
          type  : "viewerApp.dragdrop.setOpacityAllVolumes",
          value : v
        });
      });


    const tractFolderName = `${folderName} > Configure Streamlines`;
    this.gui.addController(
      "Clear Uploaded Streamlines",
      () => {
        this.dispatchEvent( clearAllTractEvent );
        this.app.viewerDocument.clearLayers([ "StreamlineHandler" ]);
        this.canvas.needsUpdate = true;
      },
      {
        folderName : tractFolderName,
        tooltip : { description : "Remove every streamline file added by dropping files." },
      }
    );

    this.gui
      .addController(
        "Visibility (all streamlines)",
        "visible", {
          args: ["visible", "hidden"], folderName : tractFolderName,
          tooltip : { description : "Show or hide every dropped streamline file." },
        } )
      .onChange(v => {
        if( typeof v !== "string" || !(v === "visible" || v === "hidden") ) { return; }
        this.dispatchEvent({
          type  : "viewerApp.dragdrop.setVisibleAllTracts",
          value : v
        });
      });


  };

  return ViewerControlCenter;
}

export { registerDragNDropFile };
