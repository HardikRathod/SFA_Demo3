import React, {useEffect, useRef, useState} from 'react';

let mapsRequest;

function loadGoogleMaps(key) {
  if (globalThis.google?.maps?.importLibrary) return Promise.resolve(globalThis.google.maps);
  mapsRequest ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const callback = 'fieldlineGoogleMapsReady';
    const params = new URLSearchParams({key, callback, loading: 'async', v: 'weekly'});
    function fail() {
      clearTimeout(timeout);
      delete globalThis[callback];
      script.remove();
      reject(new Error('Google Maps could not load.'));
    }
    const timeout = setTimeout(fail, 15000);
    globalThis[callback] = () => {
      clearTimeout(timeout);
      delete globalThis[callback];
      resolve(globalThis.google.maps);
    };
    script.src = 'https://maps.googleapis.com/maps/api/js?' + params;
    script.onerror = fail;
    document.head.append(script);
  }).catch(error => {
    mapsRequest = undefined;
    throw error;
  });
  return mapsRequest;
}

export default function BranchMap({address, latitude, longitude, onPick}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [ready, setReady] = useState(false);
  const host = useRef(null);
  const mapTools = useRef(null);
  const requestId = useRef(0);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let listener;
    async function openMap() {
      try {
        setStatus('Loading Google Maps…');
        const response = await fetch('/api/maps-config', {signal: controller.signal});
        if (!response.ok) throw new Error('Map settings are unavailable.');
        const {browserKey, mapId} = await response.json();
        if (!browserKey) {
          setStatus('Google Maps is not configured. You can enter coordinates manually.');
          return;
        }
        const maps = await loadGoogleMaps(browserKey);
        if (controller.signal.aborted) return;
        const [{Map}, {AdvancedMarkerElement}, {Geocoder}] = await Promise.all([
          maps.importLibrary('maps'), maps.importLibrary('marker'), maps.importLibrary('geocoding'),
        ]);
        if (controller.signal.aborted) return;
        const map = new Map(host.current, {center: {lat: 20, lng: 0}, zoom: 2, mapId: mapId || 'DEMO_MAP_ID'});
        const marker = new AdvancedMarkerElement();
        const geocoder = new Geocoder();
        mapTools.current = {map, marker, geocoder};
        listener = map.addListener('click', async event => {
          if (!event.latLng) return;
          const pickId = ++requestId.current;
          const point = event.latLng.toJSON();
          onPick(point, event.placeId ?? '');
          if (!event.placeId) {
            try {
              const {results} = await geocoder.geocode({location: point});
              if (!controller.signal.aborted && pickId === requestId.current) {
                onPick(point, results[0]?.place_id ?? '');
              }
            } catch {
              // Coordinates can be saved even when Google cannot resolve a place.
            }
          }
        });
        setStatus('');
        setReady(true);
      } catch (error) {
        if (!controller.signal.aborted) setStatus(error.message);
      }
    }
    openMap();
    return () => {
      controller.abort();
      requestId.current++;
      listener?.remove();
      mapTools.current = null;
    };
  }, [open, onPick]);

  useEffect(() => {
    const tools = mapTools.current;
    if (!ready || !tools) return;
    if (latitude && longitude) {
      const point = {lat: Number(latitude), lng: Number(longitude)};
      if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return;
      tools.marker.position = point;
      tools.marker.map = tools.map;
      tools.map.panTo(point);
      if (tools.map.getZoom() < 12) tools.map.setZoom(16);
    } else {
      tools.marker.map = null;
    }
  }, [latitude, longitude, ready]);

  async function findAddress() {
    const activeRequest = ++requestId.current;
    const tools = mapTools.current;
    setStatus('Searching address…');
    try {
      const {results} = await tools.geocoder.geocode({address: query.trim()});
      if (activeRequest !== requestId.current) return;
      onPick(results[0].geometry.location.toJSON(), results[0].place_id ?? '');
      setStatus('');
    } catch {
      if (activeRequest === requestId.current) setStatus('Address not found. Try a more specific address or pick a point on the map.');
    }
  }

  if (!open) return <button type="button" className="outline" onClick={() => {
    setQuery(address);
    setOpen(true);
  }}>Pick location on Google Maps</button>;

  return <div className="admin-branch-map">
    {ready && <div className="admin-map-search">
      <input aria-label="Search branch address" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (query.trim()) findAddress(); } }}/>
      <button type="button" className="outline" disabled={!query.trim()} onClick={findAddress}>Find address</button>
    </div>}
    {status && <p role="status">{status}</p>}
    <div className="admin-map-canvas" hidden={!ready} ref={host}/>
  </div>;
}
