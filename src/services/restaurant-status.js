const INDIA_TIME_ZONE = 'Asia/Kolkata';
const localTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: INDIA_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
});

const systemClock = () => new Date();
const openHoursPattern =
  /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

function minutesSinceMidnight(hour, minute) {
  return Number(hour) * 60 + Number(minute);
}

export function getRestaurantStatus(restaurant, clock = systemClock) {
  if (restaurant.is_open !== true) return 'closed';

  const now = clock();
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new TypeError('clock must return a valid Date');
  }

  const match = openHoursPattern.exec(restaurant.open_hours);
  if (!match) {
    throw new Error(`Invalid open_hours for restaurant ${restaurant.id}`);
  }

  const openingTime = minutesSinceMidnight(match[1], match[2]);
  const closingTime = minutesSinceMidnight(match[3], match[4]);
  if (openingTime === closingTime) {
    throw new Error(`Invalid open_hours for restaurant ${restaurant.id}`);
  }

  const parts = Object.fromEntries(
    localTimeFormatter.formatToParts(now).map(({ type, value }) => [type, value])
  );
  const currentTime = minutesSinceMidnight(parts.hour, parts.minute);
  const isWithinHours =
    openingTime < closingTime
      ? currentTime >= openingTime && currentTime < closingTime
      : currentTime >= openingTime || currentTime < closingTime;

  return isWithinHours ? 'open' : 'closed';
}
