import { dayColor } from '../dayColors.js';

export default function DayTabs({ days, activeDay, onSelect }) {
  return (
    <div className="day-tabs" role="tablist" aria-label="Itinerary days">
      {days.map((day) => {
        const color = dayColor(day.day);
        const active = day.day === activeDay;
        const stopCount = day.stops.filter((s) => s.type === 'stop').length;

        return (
          <button
            key={day.day}
            role="tab"
            type="button"
            id={`day-tab-${day.day}`}
            aria-selected={active}
            aria-controls={`day-panel-${day.day}`}
            className={active ? 'day-tab is-active' : 'day-tab'}
            style={{
              '--day-color': color,
              borderColor: active ? color : 'transparent',
              background: active ? color : undefined,
            }}
            onClick={() => onSelect(day.day)}
          >
            <span className="day-tab-title">Day {day.day}</span>
            <span className="day-tab-meta">
              {stopCount === 0
                ? 'Free day'
                : `${stopCount} stop${stopCount === 1 ? '' : 's'}`}
            </span>
          </button>
        );
      })}
    </div>
  );
}
