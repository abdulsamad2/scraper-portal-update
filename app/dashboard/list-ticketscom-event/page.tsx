"use client";
import { useRouter } from 'next/navigation';
import TicketscomEventForm from './TicketscomEventForm';

export default function ListTicketscomEventPage() {
  const router = useRouter();

  return (
    <div className="min-h-screen bg-gray-50">
      <TicketscomEventForm
        mode="create"
        onCancel={() => router.push('/dashboard/events')}
        onSuccess={() => router.push('/dashboard/events')}
      />
    </div>
  );
}
