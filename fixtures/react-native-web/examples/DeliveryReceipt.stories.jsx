import { useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';

function DeliveryReceipt({ origin, destination, cargo, reference }) {
  const [received, setReceived] = useState(false);
  return <View style={{ gap: 14 }}>
    <Text accessibilityRole="header" style={{ fontSize: 28, fontWeight: '800', color: '#173642' }}>
      {origin} → {destination}
    </Text>
    <Text style={{ color: '#475e66' }}>{reference} · {cargo}</Text>
    <Pressable accessibilityRole="button" testID="receive-cargo"
      disabled={received} onPress={() => setReceived(true)}
      style={{ backgroundColor: received ? '#e2f2e8' : '#175a52', borderRadius: 8, padding: 14 }}>
      <Text style={{ color: received ? '#13523e' : '#fff', fontWeight: '700', textAlign: 'center' }}>
        {received ? '화물 인수 완료' : '화물 인수 확인'}
      </Text>
    </Pressable>
  </View>;
}

function ReceiptFrame(Story, { parameters }) {
  const { shift, depot } = parameters.delivery;
  const { width } = useWindowDimensions();
  return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#eaf1ef' }}>
    <View style={{ width: Math.min(360, width - 32), padding: 22, gap: 18,
      backgroundColor: '#fff', borderColor: '#c8d9d3', borderWidth: 1, borderRadius: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ color: '#216751', fontWeight: '700' }}>{depot}</Text>
        <Text style={{ color: '#576b65' }}>{shift}</Text>
      </View>
      <Story/>
    </View>
  </View>;
}

export default {
  title: '운송/인수증',
  component: DeliveryReceipt,
  args: { origin: '부산', destination: '서울', cargo: '1톤 카고', reference: 'SD-2714' },
  parameters: { layout: 'fullscreen', delivery: { depot: '부산 배차실', shift: '주간 운송' } },
  decorators: [ReceiptFrame],
};

export const NightDelivery = {
  name: '야간 인수',
  parameters: { delivery: { shift: '야간 운송', pallets: 3 } },
  decorators: [(Story, { args, parameters }) => Story({
    args: { ...args, cargo: args.cargo + ' · ' + parameters.delivery.pallets + '팔레트' },
  })],
};
