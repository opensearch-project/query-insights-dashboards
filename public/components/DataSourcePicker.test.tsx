/*
 * Copyright OpenSearch Contributors
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { DataSourceSelectableConfig } from 'src/plugins/data_source_management/public';
import { DataSourceMenu, DataSourceMenuProps } from './DataSourcePicker';
import { getDataSourceFromUrl } from '../utils/datasource-utils';

const setUrlDataSource = (dataSource?: { id: string; label: string }) => {
  window.history.replaceState(
    {},
    '',
    dataSource ? `/?dataSource=${encodeURIComponent(JSON.stringify(dataSource))}` : '/'
  );
};

describe('DataSourceMenu', () => {
  beforeEach(() => {
    setUrlDataSource();
  });

  it('ignores picker initialization and does not remount when the callback changes', () => {
    const selectedDataSource = { id: 'source-a', label: 'Source A' };
    const nextDataSource = { id: 'source-b', label: 'Source B' };
    const firstSelectionCallback = jest.fn();
    const latestSelectionCallback = jest.fn();
    const setDataSource = jest.fn();
    setUrlDataSource(selectedDataSource);

    const getDataSourceMenu = jest.fn(() => {
      const MockDataSourceMenu = ({ componentConfig }: any) => {
        useEffect(() => {
          componentConfig.onSelectedDataSources([selectedDataSource]);
          // The real selectable menu reports its active option when it mounts.
          // eslint-disable-next-line react-hooks/exhaustive-deps
        }, []);

        return (
          <button
            type="button"
            onClick={() => componentConfig.onSelectedDataSources([nextDataSource])}
          >
            Select source
          </button>
        );
      };

      return MockDataSourceMenu;
    });

    const commonProps = {
      dataSourceManagement: { ui: { getDataSourceMenu } } as any,
      depsStart: { dataSource: { dataSourceEnabled: true } } as any,
      coreStart: {
        savedObjects: { client: {} },
        notifications: {},
      } as any,
      params: { setHeaderActionMenu: undefined } as any,
      setDataSource,
      selectedDataSource,
      onManageDataSource: jest.fn(),
      dataSourcePickerReadOnly: false,
    };

    const { rerender } = render(
      <DataSourceMenu {...commonProps} onSelectedDataSource={firstSelectionCallback} />
    );

    expect(getDataSourceMenu).toHaveBeenCalledTimes(1);
    expect(firstSelectionCallback).not.toHaveBeenCalled();

    rerender(<DataSourceMenu {...commonProps} onSelectedDataSource={latestSelectionCallback} />);

    expect(getDataSourceMenu).toHaveBeenCalledTimes(1);
    expect(latestSelectionCallback).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Select source' }));

    expect(latestSelectionCallback).toHaveBeenCalledTimes(1);
    expect(setDataSource).toHaveBeenLastCalledWith(nextDataSource);
  });

  it('reloads when the picker reports the selected data source while the URL names another', async () => {
    const selectedDataSource = { id: 'source-x', label: 'Source X' };
    const onSelectedDataSource = jest.fn();
    const setDataSource = jest.fn();
    let reportSelection: () => void = () => undefined;

    // Like DataSourceSelectable, report the active option after the data sources load.
    const MockDataSourceMenu = ({
      componentConfig,
    }: {
      componentConfig: DataSourceSelectableConfig;
    }) => {
      reportSelection = () => componentConfig.onSelectedDataSources(componentConfig.activeOption!);
      return null;
    };
    const menuProps = {
      dataSourceManagement: { ui: { getDataSourceMenu: () => MockDataSourceMenu } },
      depsStart: { dataSource: { dataSourceEnabled: true } },
      coreStart: { savedObjects: { client: {} }, notifications: {} },
      params: { setHeaderActionMenu: undefined },
    } as unknown as Pick<
      DataSourceMenuProps,
      'dataSourceManagement' | 'depsStart' | 'coreStart' | 'params'
    >;

    render(
      <DataSourceMenu
        {...menuProps}
        setDataSource={setDataSource}
        selectedDataSource={selectedDataSource}
        onManageDataSource={jest.fn()}
        onSelectedDataSource={onSelectedDataSource}
        dataSourcePickerReadOnly={false}
      />
    );

    await act(async () => {
      reportSelection();
    });

    expect(getDataSourceFromUrl()).toEqual(selectedDataSource);
    expect(setDataSource).toHaveBeenCalledWith(selectedDataSource);
    expect(onSelectedDataSource).toHaveBeenCalledTimes(1);

    await act(async () => {
      reportSelection();
    });

    expect(onSelectedDataSource).toHaveBeenCalledTimes(1);
  });
});
