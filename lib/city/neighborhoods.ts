export type Neighborhood = {
  id: string;
  name: string;
  shortName: string;
  setting: string;
  useCase: string;
  longitude: number;
  latitude: number;
  altitude: number;
  range: number;
  heading: number;
};

/** Camera focus points, deliberately not administrative boundaries. WGS84. */
export const neighborhoods: Neighborhood[] = [
  {
    id: 'eixample',
    name: 'La Dreta de l’Eixample',
    shortName: 'Eixample',
    setting: 'THE CITY GRID',
    useCase: 'Street networks, building overlays, and dense urban systems.',
    longitude: 2.1649,
    latitude: 41.3948,
    altitude: 45,
    range: 1750,
    heading: 35,
  },
  {
    id: 'poblenou',
    name: 'El Poblenou',
    shortName: 'Poblenou',
    setting: 'THE INNOVATION DISTRICT',
    useCase: 'Connected places, sensor networks, and mobility experiments.',
    longitude: 2.2007,
    latitude: 41.4032,
    altitude: 12,
    range: 1650,
    heading: 30,
  },
  {
    id: 'gotic',
    name: 'El Barri Gòtic',
    shortName: 'Barri Gòtic',
    setting: 'THE HISTORIC CORE',
    useCase: 'Fine-grained geometry, pedestrian routes, and heritage overlays.',
    longitude: 2.1765,
    latitude: 41.3834,
    altitude: 20,
    range: 1200,
    heading: 15,
  },
  {
    id: 'barceloneta',
    name: 'La Barceloneta',
    shortName: 'Barceloneta',
    setting: 'THE WATERFRONT',
    useCase: 'Coastal conditions, public space, and visitor-flow scenarios.',
    longitude: 2.1895,
    latitude: 41.379,
    altitude: 5,
    range: 1650,
    heading: 330,
  },
];

export const overview: Neighborhood = {
  id: 'overview',
  name: 'Barcelona',
  shortName: 'Barcelona',
  setting: 'PHASE 01 · FOUR FOCUS AREAS',
  useCase: 'One city. Four distinct settings for your next experiment.',
  longitude: 2.177,
  latitude: 41.391,
  altitude: 30,
  range: 7000,
  heading: 25,
};

export const waterfront: Neighborhood[] = [
  {
    id: 'port-vell',
    name: 'Port Vell',
    shortName: 'Port Vell',
    setting: 'BOATS & MARINA',
    useCase:
      'Harbor and marina context for vessel, berth, and waterfront overlays.',
    longitude: 2.1838,
    latitude: 41.3769,
    altitude: 3,
    range: 1750,
    heading: 350,
  },
  {
    id: 'port-olimpic',
    name: 'Port Olímpic',
    shortName: 'Port Olímpic',
    setting: 'BOATS & MARINA',
    useCase: 'Marina, breakwaters, and the meeting point of city and sea.',
    longitude: 2.2019,
    latitude: 41.3865,
    altitude: 3,
    range: 1550,
    heading: 325,
  },
  {
    id: 'barceloneta-beach',
    name: 'Platja de la Barceloneta',
    shortName: 'Barceloneta beach',
    setting: 'BEACH & PROMENADE',
    useCase: 'Beach and promenade context for coastal and public-space layers.',
    longitude: 2.193,
    latitude: 41.3798,
    altitude: 2,
    range: 1400,
    heading: 325,
  },
  {
    id: 'bogatell',
    name: 'Platja del Bogatell',
    shortName: 'Bogatell beach',
    setting: 'BEACH & COASTLINE',
    useCase:
      'Open coastline for beach conditions and environmental experiments.',
    longitude: 2.2109,
    latitude: 41.3916,
    altitude: 2,
    range: 1550,
    heading: 330,
  },
];
