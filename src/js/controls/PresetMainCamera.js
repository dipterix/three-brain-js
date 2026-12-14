import { Vector3 } from 'three';
import download from 'downloadjs';
import { CONSTANTS } from '../core/constants.js';
import { bidsFileName } from '../utils/bidsFileName.js';

// 3. Reset Camera
// 4. Camera Position

function registerPresetMainCamera( ViewerControlCenter ){

  ViewerControlCenter.prototype.addPreset_resetCamera = function(){
    const folderName = CONSTANTS.FOLDERS[ 'reset-main-camera' ];
    this.gui.addController( 'Reset Canvas', () => {
      this.canvas.resetCanvas();
    }, {
      folderName: folderName,
      tooltip : { description : "Put the 3D camera back to its starting position and zoom." },
    });

  };

  ViewerControlCenter.prototype.addPreset_copyViewerState = function(){
    const folderName = CONSTANTS.FOLDERS[ 'copy-viewer-state' ];

    // one row, "Controller State [Copy][Download]": two buttons, each its own
    // controller (see `layoutButtonRow`)
    const ctrlCopy = this.gui.addController("Copy Controller State", () => {
      this.getControllerData({ saveToClipboard : true });
    }, {
      folderName: folderName,
      moreArgs : { label : "Controller State", title : "Copy" },
      tooltip : {
        description : "Copy the control panel settings, to apply later with Paste to Set State.",
      },
    });

    const ctrlDownload = this.gui.addController("Download Controller State", () => {
      const data = this.getControllerData();
      // e.g. sub-yael_demo_001_datetime-20261212T180000_controllerstate.json
      download(
        JSON.stringify( data, null, 2 ),
        bidsFileName({
          subject   : this.canvas.get_state( "target_subject", "Unknown" ),
          suffix    : "controllerstate",
          extension : "json",
        }),
        "application/json"
      );
    }, {
      folderName: folderName,
      moreArgs : { title : "Download" },
      tooltip : {
        description : "Download the control panel settings as a JSON file. Drop the file " +
          "on a viewer, or paste its text in Paste to Set State, to apply them.",
      },
    });

    this.gui.layoutButtonRow([ ctrlCopy, ctrlDownload ]);

    let stateText = "";

    const ctrlApplyState = this.gui.addController("Paste to Set State", "", {
      folderName: folderName,
      tooltip : { description : "Paste copied control panel settings here to apply them." },
    })
      .onChange((v) => {
        const currentText = v.trim();
        stateText = currentText;

        if( stateText !== "" ) {
          setTimeout(() => {
            if( stateText === "" || stateText !== currentText ) { return; }
            try {
              const data = JSON.parse( stateText );
              if( typeof data === "object" && data !== null ) {
                if ( data.isThreeBrainControllerData ) {
                  const controllerData = data.controllerData;
                  if( controllerData && typeof controllerData === "object") {
                    this.gui.load( controllerData );
                  }
                  const cameraData = data.cameraState;
                  if( cameraData && typeof cameraData === "object" ) {
                    this.canvas.mainCamera.setState( cameraData );
                  }
                  ctrlApplyState.setValue("");
                } else if ( data.isThreeBrainTransition ) {
                  const transitionData = data.transitionData;
                  if( Array.isArray(transitionData) ) {
                    let transitionParams = data.parameters;
                    if(!transitionParams || typeof transitionParams !== "object") {
                      transitionParams = {};
                    }
                    transitionParams.autoDispose = true;
                    const transition = this.app.addTransitions(transitionData, transitionParams);
                    transition.start();
                    ctrlApplyState.setValue("");
                  }
                }
              }
            } catch (e) {
              console.warn(e);
            }
          }, 500);
        }
      });

  }

  ViewerControlCenter.prototype.initializeCameraPosition = function(){
    if( this.canvas.mainCamera.needsReset ){
      /**
       * initialize camera position. This requires `.mainCamera.needsReset` from Canvas
       * If .mainCamera.needsReset=false, this means we are in shiny_mode and the widget
       * has already been loaded once
       */
      const cameraPosition = new Vector3().fromArray(
        this.settings.camera_pos
      );
      cameraPosition.forceZUp = true;
      this.canvas.mainCamera.setPosition( cameraPosition );
      this.canvas.needsUpdate = true;
    }
  }

  ViewerControlCenter.prototype.addPreset_setCameraPosition2 = function(){
    const folderName = CONSTANTS.FOLDERS[ 'main-camera-position' ];
    const controller = this.gui.addController('Camera Position', '[free rotate]', {
      args : ['[free rotate]', '[lock]', 'right', 'left', 'anterior', 'posterior', 'superior', 'inferior'],
      folderName : folderName,
      tooltip : {
        description : [
          "Turn the 3D view to one side, or lock it:",
          "  - '[free rotate]': rotate with the mouse",
          "  - '[lock]': the mouse does not rotate the view",
          "  - 'right', 'left', 'anterior', 'posterior', 'superior', 'inferior': view the brain " +
            "from that side",
        ].join("\n"),
      }
    }).onChange((v) => {

      if( v === '[free rotate]' ) {
        this.canvas.trackball.enabled = true;
        return;
      }
      if( v === '[lock]' ){
        this.canvas.trackball.enabled = false;
        return;
      }
      this.canvas.trackball.enabled = true;
      this.canvas.mainCamera.setPosition2( v );
      controller.object["Camera Position"] = '[free rotate]';
      controller.updateDisplay()

      this.canvas.needsUpdate = true;
    });

    this.initializeCameraPosition();

  }


  return( ViewerControlCenter );
}

export { registerPresetMainCamera };
