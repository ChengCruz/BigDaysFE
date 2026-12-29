export interface ApiEvent {
  eventID: string;
  eventGuid: string;
  /** GUID of the user who owns the event. Only meaningful to admins, who
   *  receive every user's events from GetEventsListByUser. */
  userGuid?: string;
  eventName: string;
  eventDate: string;
  eventTime: string;
  eventLocation: string;
  noOfTable?: number;
  eventDescription?: string;
  isDeleted?: boolean;
  slug?: string;
  eventCode?: string;
  rsvpDueDate?: string | null;
  isExpired?: boolean;
  /** Set once the 90-day guest data purge has run for this event. */
  guestDataPurgedAt?: string | null;
  /** Which RSVP designer and guest form the event uses: 4 = new, 3 or missing = old. */
  designerVersion?: number;
}
