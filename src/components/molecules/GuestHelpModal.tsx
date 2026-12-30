import { Modal } from "./Modal";

interface Props {
  isOpen: boolean;
  onClose: () => void;
}

const TIPS: [string, string][] = [
  ["Where guests come from", "A guest appears when an RSVP says someone is coming. To add or delete a guest, use the RSVPs page."],
  ["Parties and pax", "A party is one reply. Pax is how many people it brings, the person who replied included."],
  ["Table", "Press the table name or Assign table to seat a party. A table can go over capacity, and you are told when it does."],
  ["QR", "Generate QR creates codes for your guests. View or revoke a code from the ••• menu."],
  ["WhatsApp", "Opens a ready-made invite. It is off when the guest has no phone number."],
  ["••• menu", "Edit the guest, remove them from a table, record a gift, manage their QR code or open check-in."],
  ["Gift and seat code", "A recorded gift shows beside the name. The seat code (e.g. A-03) appears once seated: write it on their angpao envelope."],
];

export function GuestHelpModal({ isOpen, onClose }: Props) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Guest Page Guide" className="!max-w-xl" showCloseButton>
      <dl className="space-y-4">
        {TIPS.map(([term, text]) => (
          <div key={term}>
            <dt className="text-sm font-semibold">{term}</dt>
            <dd className="text-sm text-gray-500 dark:text-gray-400">{text}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
