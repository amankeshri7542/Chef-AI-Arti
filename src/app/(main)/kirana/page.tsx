import type { Metadata } from 'next';
import KiranaClient from './KiranaClient';

export const metadata: Metadata = {
  title: 'Kirana list · Chef Arti',
};

export default function KiranaPage() {
  return <KiranaClient />;
}
