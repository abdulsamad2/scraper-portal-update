"use client";
import { useRouter } from 'next/navigation';
import AtgEventForm from './AtgEventForm';

export default function ListAtgEventPage() {
  const router = useRouter();

  return (
    <div className="min-h-screen bg-gray-50">
      <AtgEventForm
        mode="create"
        onCancel={() => router.push('/dashboard/events')}
        onSuccess={() => router.push('/dashboard/events')}
      />
    </div>
  );
}
