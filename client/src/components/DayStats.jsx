import { formatMinutes, formatMoney } from '../dayColors.js';

export default function DayStats({ day, color }) {
  const stopCount = day.stops.filter((item) => item.type === 'stop').length;

  const stats = [
    { label: 'Stops', value: String(stopCount) },
    { label: 'Distance', value: `${day.distanceKm} km` },
    { label: 'Travel', value: formatMinutes(day.totalTravelMin) },
    { label: 'Est. cost', value: formatMoney(day.totalCost) },
    { label: 'Ends', value: day.endTime },
  ];

  return (
    <dl className="day-stats" style={{ borderColor: color }}>
      {stats.map((stat) => (
        <div className="day-stat" key={stat.label}>
          <dt>{stat.label}</dt>
          <dd style={{ color }}>{stat.value}</dd>
        </div>
      ))}
    </dl>
  );
}
