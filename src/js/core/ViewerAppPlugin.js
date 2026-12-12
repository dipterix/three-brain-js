import { EventDispatcher } from 'three';

const pluginDisposeEvent = { type : "viewerApp.plugin.dispose" };

const pluginBindAppEvent = { type : "viewerApp.plugin.bindApp" };

/**
 * The plugin classes this bundle ships, by the name a bookmark script asks
 * `threeBrain.Plugins` for. `index.js` fills it, freezes it, and exports it as
 * `Plugins`. A class missing from here is someone's own, and travels inside its
 * bookmark scripts as source text (see `BookmarkPlugin.getBookmarkScript`).
 */
const Plugins = {};

class ViewerAppPlugin extends EventDispatcher {

  constructor() {
    super();
    this.isViewerAppPlugin = true;
  };

  bindApp( app ) {
    this.app = app;
    this.dispatchEvent( pluginBindAppEvent );
  }

  dispose() {
    this.dispatchEvent( pluginDisposeEvent );
    this.app = undefined;
  }

}

/**
 * A plugin that can be saved as a browser bookmark (a "bookmarklet").
 *
 * `getBookmarkScript()` writes a standalone script. Run on any page, which is
 * what clicking the bookmark does, it rebuilds this plugin as
 * `new <its class>( state )` for every threeBrain viewer on the page (frames
 * from the same site included, such as the modules of a RAVE dashboard) and
 * binds each copy with `bindApp( app )`.
 *
 * To write a plugin of your own, extend this class:
 *   - everything the plugin needs goes in one JSON-safe `state` object, the
 *     constructor's first argument (kept as `this.state`);
 *   - act in `bindApp( app )`, after calling `super.bindApp( app )`;
 *   - a class that `threeBrain.Plugins` does not ship travels inside the
 *     bookmark as its source text, so it must be self-contained: it may use
 *     the page's globals (`threeBrain`, `THREE`, `document`) and the classes it
 *     extends, but nothing else from the scope it was written in.
 *
 * @example
 * class SetBackground extends threeBrain.Plugins.BookmarkPlugin {
 *   bindApp( app ) {
 *     super.bindApp( app );
 *     app.controllerGUI.getController( "Background Color" ).setValue( this.state.color );
 *     this.dispose();
 *   }
 * }
 * const script = new SetBackground({ color : "#000000" }).getBookmarkScript();
 * // the address of the bookmark
 * const url = "javascript:" + encodeURIComponent( script );
 */
class BookmarkPlugin extends ViewerAppPlugin {

  constructor( state = {} ) {
    super();
    this.isBookmarkPlugin = true;
    this.state = state;
  };

  /**
   * The script that starts this plugin again on any page, with the same state.
   * Plain JavaScript; prefix `"javascript:"` and URL-encode it for a bookmark.
   */
  getBookmarkScript() {

    // The script asks the page's own bundle for a class it ships. Classes in
    // between, someone's own, are not there, so they go in as source, base first.
    const ownClasses = [];
    let cls = this.constructor;
    let shippedName;
    while( typeof cls === "function" ) {
      shippedName = Object.keys( Plugins ).find( name => Plugins[ name ] === cls );
      if( shippedName ) { break; }
      ownClasses.unshift( cls );
      cls = Object.getPrototypeOf( cls );
    }
    if( !shippedName ) {
      throw new Error( "A bookmark plugin must extend threeBrain.Plugins.BookmarkPlugin." );
    }

    let getClass = `P[${ JSON.stringify( shippedName ) }]`;
    if( ownClasses.length ) {
      // Each class is bound to its own name, so the next one can extend it.
      // The inner function lets those names shadow the shipped ones.
      const body = ownClasses.map(( c, i ) => {
        const source = Function.prototype.toString.call( c );
        if( i === ownClasses.length - 1 ) { return `return (${ source });`; }
        if( !c.name ) {
          throw new Error( "A class that another bookmark plugin extends needs a name." );
        }
        return `const ${ c.name } = (${ source });`;
      }).join( "\n" );
      // built in the frame's own realm, so its code sees that page's globals
      getClass = `new w.Function(...Object.keys(P), ${
        JSON.stringify( `return (() => {\n${ body }\n})();` ) })(...Object.values(P))`;
    }

    // `void`: a bookmark whose script returns a value replaces the page with it
    return [
      `void (() => {`,
      `const state = ${ JSON.stringify( this.state ) };`,
      `let viewers = 0, started = 0, failed = 0;`,
      `const visit = (w) => {`,
      // another site's frame cannot be read
      `let doc, P;`,
      `try { doc = w.document; P = w.threeBrain && w.threeBrain.Plugins; } catch (e) {}`,
      `if (doc) {`,
      `const apps = [];`,
      `doc.querySelectorAll(".threejs-brain-canvas").forEach((el) => {`,
      `const app = el.threeBrainViewerApp;`,
      `if (app && app.isViewerApp) { apps.push(app); }`,
      `});`,
      `viewers += apps.length;`,
      `if (apps.length && P) {`,
      `let C;`,
      `try { C = ${ getClass }; } catch (e) { failed++; console.error(e); }`,
      // a copy of the state each, and one viewer failing does not stop the next
      `if (C) { apps.forEach((app) => {`,
      `try { new C(JSON.parse(JSON.stringify(state))).bindApp(app); started++; }`,
      `catch (e) { failed++; console.error(e); }`,
      `}); }`,
      `}`,
      `}`,
      `for (let i = 0; i < w.frames.length; i++) { visit(w.frames[i]); }`,
      `};`,
      `visit(window);`,
      `if (failed) { alert("This threeBrain bookmark failed to start. The browser console has the error."); }`,
      `else if (!viewers) { alert("No threeBrain viewer on this page."); }`,
      `else if (!started) { alert("This threeBrain viewer is too old for this bookmark. Please update threeBrain."); }`,
      `})();`,
    ].join( "" );
  }

}


export { ViewerAppPlugin, BookmarkPlugin, Plugins, pluginDisposeEvent, pluginBindAppEvent };
