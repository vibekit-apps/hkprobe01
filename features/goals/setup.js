// The app's own goal settings, read when the app starts.
'use strict';

module.exports = {
  // Goals everybody starts with. Each needs an id of its own that never changes: the app's
  // code adds to it by that id, and a person who removes one does not get it back.
  //   { id: 'water', title: 'Water', unit: 'glasses', target: 8, per: 'day' },
  //   { id: 'workouts', title: 'Workouts', unit: 'workouts', target: 3, per: 'week' },
  goals: [],
  forgive: false,   // true: one missed day in any seven does not end a run of days
  weekStartsOn: 1,  // 1 Monday, 0 Sunday
};
