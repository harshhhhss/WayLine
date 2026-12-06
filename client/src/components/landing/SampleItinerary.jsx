/**
 * A read-only sample of what Wayline produces.
 *
 * It sits where the oversized logo used to, and does a job the logo did not:
 * it shows the actual output — two timed stops, a travel connector, local
 * names, verification badges and a day summary — so the value is legible
 * before anyone fills in the form.
 *
 * EVERYTHING HERE IS STATIC AND LABELLED "Example".
 * The badges show both a confirmed and a corrected stop deliberately, because
 * "corrected" is the state most people have never seen in a travel app and it
 * is the one that explains what Wayline is for. No prices are shown at all,
 * so nothing can be mistaken for a live quote.
 */

import { ArrowDown, BadgeCheck, Clock, PencilLine, Route } from 'lucide-react';

const STOPS = [
  {
    time: '09:00',
    until: '10:15',
    name: 'Kinkaku-ji',
    localName: '金閣寺',
    category: 'Temple',
    status: 'confirmed',
  },
  {
    time: '10:40',
    until: '12:10',
    name: 'Nijo Castle',
    localName: '二条城',
    category: 'History',
    status: 'corrected',
    moved: '1.2 km',
  },
];

const BADGE = {
  confirmed: {
    icon: BadgeCheck,
    label: 'Verified',
    className: 'samp-badge is-confirmed',
    title: 'Found in OpenStreetMap where the model said it was.',
  },
  corrected: {
    icon: PencilLine,
    label: 'Location fixed',
    className: 'samp-badge is-corrected',
    title: 'Found in OpenStreetMap somewhere else; the coordinates were corrected.',
  },
};

export default function SampleItinerary() {
  return (
    <figure className="samp" aria-labelledby="samp-caption">
      <figcaption className="samp-caption" id="samp-caption">
        <span className="samp-tag">Example</span>
        <span className="samp-caption-text">
          A real Wayline day — not a live plan
        </span>
      </figcaption>

      <div className="samp-card">
        <header className="samp-head">
          <span className="samp-day">Day 1</span>
          <span className="samp-city">Kyoto · Sun 20 Dec</span>
        </header>

        <ol className="samp-stops">
          {STOPS.map((stop, index) => {
            const badge = BADGE[stop.status];
            return (
              <li className="samp-stop" key={stop.name}>
                <span className="samp-time" aria-hidden="true">
                  <span className="samp-time-start">{stop.time}</span>
                  <span className="samp-time-end">{stop.until}</span>
                </span>

                <span className="samp-dot" aria-hidden="true">
                  {index + 1}
                </span>

                <span className="samp-body">
                  <span className="samp-name">
                    {stop.name}
                    <span className="samp-local">{stop.localName}</span>
                  </span>
                  <span className="samp-meta">
                    <span className="samp-cat">{stop.category}</span>
                    <span className={badge.className} title={badge.title}>
                      <badge.icon size={11} aria-hidden="true" />
                      {badge.label}
                      {stop.moved ? ` · ${stop.moved}` : ''}
                    </span>
                  </span>
                </span>
              </li>
            );
          })}
        </ol>

        <p className="samp-connector">
          <ArrowDown size={13} aria-hidden="true" />
          25 min across town
        </p>

        <footer className="samp-foot">
          <span>
            <Route size={13} aria-hidden="true" /> 6.2 km
          </span>
          <span>
            <Clock size={13} aria-hidden="true" /> ends 17:40
          </span>
          <span className="samp-score">
            <BadgeCheck size={13} aria-hidden="true" /> 14 of 15 verified
          </span>
        </footer>
      </div>
    </figure>
  );
}
