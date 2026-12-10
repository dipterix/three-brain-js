import { matchWordStarts } from '../utility/matchWordStarts.js';

// "Search controls": a text box under the logo that lists the control panel
// rows whose name, or else whose description, matches what is typed: the starts
// of the words, such as "sm" or "surmat" for "Surface Material" (see
// `matchWordStarts`). The list floats over the folders, down to the bottom of
// the viewer at most. Choosing a match opens its folder, scrolls to the row and
// flashes its label, as `Controller details` does.

// the most matches listed at once
const MAX_MATCHES = 10;

function registerPresetControllerSearch( ViewerControlCenter ) {

  ViewerControlCenter.prototype.addPreset_controllerSearch = function() {
    const $search = document.createElement( "div" );
    $search.classList.add( "threejs-control-search" );

    // a text box: `MouseKeyboard` never takes what is typed into one as a
    // shortcut. It is not a panel controller, so it stays out of bookmarks,
    // state reports and `Controller details`
    const $input = document.createElement( "input" );
    $input.type = "text";
    $input.placeholder = "Search controls";
    $input.setAttribute( "aria-label", "Search the control panel" );
    $input.autocomplete = "off";
    $input.spellcheck = false;

    const $results = document.createElement( "div" );
    $results.classList.add( "threejs-control-search-results" );
    $results.setAttribute( "role", "listbox" );
    $results.hidden = true;
    // keep the focus in the box, so the list stays open until a click on a
    // match lands, and while its scroll bar is dragged
    $results.addEventListener( "pointerdown", ( event ) => { event.preventDefault(); });

    $search.append( $input, $results );
    // The header under the logo (see `ViewerApp`), not among the folders:
    // Tweakpane places each new folder by its own folder count, which an extra
    // element there would throw off.
    this.app.$panelHeader.appendChild( $search );
    const $panel = this.app.$settingsPanel;

    // `{ controller, label, description }`, closest first; `active` is the one
    // Enter picks
    let matches = [];
    let active = 0;

    const $note = ( text ) => {
      const $el = document.createElement( "div" );
      $el.classList.add( "threejs-control-search-note" );
      $el.innerText = text;
      return $el;
    };

    // draws the list, or hides it when `open` is false or nothing is typed
    const render = ( open = true ) => {
      $results.replaceChildren();
      $results.hidden = !open || $input.value.trim() === "";
      if( $results.hidden ) {
        // the panel takes its own height again (see below)
        $panel.style.minHeight = "";
        return;
      }
      if( !matches.length ) {
        $results.appendChild( $note( "No matching controls" ) );
      }
      matches.slice( 0, MAX_MATCHES ).forEach(( match, index ) => {
        const $row = document.createElement( "div" );
        $row.classList.add( "threejs-control-search-result" );
        $row.classList.toggle( "active", index === active );
        $row.setAttribute( "role", "option" );
        $row.setAttribute( "aria-selected", index === active ? "true" : "false" );

        const $name = document.createElement( "div" );
        $name.classList.add( "threejs-control-search-name" );
        $name.innerText = match.label;
        $row.appendChild( $name );

        // names are unique, so no folder is shown; the description shows two
        // lines, and hovering the row shows all of it
        if( match.description ) {
          const $description = document.createElement( "div" );
          $description.classList.add( "threejs-control-search-description" );
          $description.textContent = match.description;
          $row.appendChild( $description );
          $row.title = match.description;
        }

        $row.addEventListener( "click", () => { choose( index ); });
        $results.appendChild( $row );
      });
      if( matches.length > MAX_MATCHES ) {
        $results.appendChild( $note( `${ matches.length - MAX_MATCHES } more: keep typing to narrow` ) );
      }

      // the list floats over the folders and reaches down to the bottom of the
      // viewer at most; past that, it scrolls
      const viewerBottom = this.app.$wrapper.getBoundingClientRect().bottom;
      // The panel cuts off whatever overflows it, and it is only as tall as its
      // folders, shorter than the viewer when most are closed: while the list
      // is open, the panel reaches the bottom of the viewer too
      $panel.style.minHeight = `${ viewerBottom - $panel.getBoundingClientRect().top }px`;
      const listTop = $results.getBoundingClientRect().top;
      $results.style.maxHeight = `${ Math.max( viewerBottom - listTop, 0 ) }px`;

      // keep the active match in view as the arrow keys move it
      const $active = $results.querySelector( ".threejs-control-search-result.active" );
      if( $active ) {
        const row = $active.getBoundingClientRect();
        const list = $results.getBoundingClientRect();
        if( row.top < list.top ) {
          $results.scrollTop -= list.top - row.top;
        } else if( row.bottom > list.bottom ) {
          $results.scrollTop += row.bottom - list.bottom;
        }
      }
    };

    // closes the list (the text stays) and finds the row in the panel
    const choose = ( index ) => {
      const match = matches[ index ];
      if( !match ) { return; }
      render( false );
      match.controller.highlight();
    };

    // matches the rows the panel shows against the text, then draws the list
    const update = () => {
      const query = $input.value;
      const found = [];
      this.gui.controllersRecursive().forEach(( controller, order ) => {
        // only rows the panel shows: the row itself and every folder above it
        if( controller._hidden ) { return; }
        for( let folder = controller._folder; folder; folder = folder.parent ) {
          if( folder._pane.hidden ) { return; }
        }
        // the name on screen (`Connect` reads "Disconnect" while connected)
        const label = controller._label ?? controller._name;
        const description = controller._tooltipText !== controller._name ?
          controller._tooltipText : undefined;
        // by name; else by description, where the pieces of one typed word must
        // start neighboring words, so a short query does not match by chance
        let cost = matchWordStarts( query, label );
        let tier = 0;
        if( cost === null && typeof description === "string" ) {
          cost = matchWordStarts( query, description, { adjacent : true } );
          tier = 1;
        }
        if( cost !== null ) { found.push({ controller, label, description, tier, cost, order }); }
      });
      // name matches first, then the closest, then panel order
      found.sort(( a, b ) => a.tier - b.tier || a.cost - b.cost || a.order - b.order );
      matches = found;
      active = 0;
      // new matches start at the top of the list
      $results.scrollTop = 0;
      render();
    };

    $input.addEventListener( "input", update );
    // focusing the box again reopens the list for the text already there
    $input.addEventListener( "focus", update );
    $input.addEventListener( "blur", () => { render( false ); });
    $input.addEventListener( "keydown", ( event ) => {
      switch( event.key ) {
        case "ArrowDown":
        case "ArrowUp": {
          if( $results.hidden || !matches.length ) { return; }
          event.preventDefault();
          const shown = Math.min( matches.length, MAX_MATCHES );
          active = ( active + ( event.key === "ArrowDown" ? 1 : shown - 1 ) ) % shown;
          render();
          break;
        }
        case "Enter":
          if( !$results.hidden ) {
            event.preventDefault();
            choose( active );
          }
          break;
        case "Escape":
          // first clears the text, then leaves the box
          event.preventDefault();
          if( $input.value !== "" ) {
            $input.value = "";
            matches = [];
            render( false );
          } else {
            $input.blur();
          }
          break;
      }
    });

    // The panel is rebuilt with this preset, but the header outlasts it:
    // `ViewerControlCenter.dispose` closes the list, so the panel takes its own
    // height again, and removes the box
    this.controllerSearch = {
      dispose : () => {
        render( false );
        $search.remove();
      }
    };
  };

  return( ViewerControlCenter );
}

export { registerPresetControllerSearch };
